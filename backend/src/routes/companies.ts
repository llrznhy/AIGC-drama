import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { randomUUID } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { HTTPException } from 'hono/http-exception'
import { sessionUser, tokenHash } from '../services/auth.js'

export function companyRoutes(db: Database) {
  const app = new Hono()
  const fail = (status: 400 | 403 | 404 | 409, message: string): never => { throw new HTTPException(status, { message }) }
  app.use('*', async (c, next) => {
    if (!/^\/api\/v1\/(workspaces|platform|companies)(\/|$)/.test(c.req.path)) return next()
    const authenticated = sessionUser(db, getCookie(c, 'huobao_session'))
    if (!authenticated) return c.json({ code: 401, message: '请先登录' }, 401)
    if (c.req.path.startsWith('/api/v1/platform/') && authenticated.platform_role !== 'admin') return c.json({ code: 403, message: '仅平台管理员可操作' }, 403)
    c.header('Cache-Control', 'no-store')
    await next()
  })
  const user = (c: any) => sessionUser(db, getCookie(c, 'huobao_session'))!
  const platform = (c: any) => { if (user(c).platform_role !== 'admin') fail(403, '仅平台管理员可操作') }
  const company = (id: string) => db.prepare("SELECT id,name,kind,created_at FROM tenants WHERE id=? AND kind='company'").get(id) || fail(404, '公司不存在')
  const manager = (c: any, id: string) => {
    company(id)
    const membership = db.prepare('SELECT role FROM tenant_memberships WHERE tenant_id=? AND user_id=?').get(id, user(c).id) as any
    if (!membership || !['owner','admin'].includes(membership.role)) fail(403, '仅公司 owner/admin 可管理成员')
    return membership.role
  }
  app.get('/workspaces', c => c.json({ data: db.prepare(`SELECT t.id,t.name,m.role FROM tenants t JOIN tenant_memberships m ON t.id=m.tenant_id
    WHERE m.user_id=? AND t.kind='company' ORDER BY t.created_at,t.id`).all(user(c).id) }))
  app.post('/workspaces/switch', async c => {
    const body = await c.req.json()
    if (typeof body.tenant_id !== 'string') return c.json({ code: 400, message: '请选择公司' }, 400)
    company(body.tenant_id)
    if (!db.prepare('SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND user_id=?').get(body.tenant_id, user(c).id)) fail(403, '你不是该公司成员')
    db.prepare('UPDATE user_sessions SET tenant_id=? WHERE token_hash=?').run(body.tenant_id, tokenHash(getCookie(c, 'huobao_session')!))
    return c.json({ data: { switched: true } })
  })
  app.get('/platform/users', c => {
    platform(c)
    return c.json({ data: db.prepare('SELECT id,email,platform_role,status,created_at FROM users ORDER BY created_at').all() })
  })
  app.put('/platform/users/:id/status', async c => {
    platform(c)
    const body = await c.req.json(), id = c.req.param('id')
    if (!['active','disabled'].includes(body.status)) fail(400, '无效状态')
    if (id === user(c).id && body.status === 'disabled') fail(409, '不能禁用当前管理员自身')
    const target = db.prepare('SELECT platform_role,status FROM users WHERE id=?').get(id) as any
    if (!target) fail(404, '用户不存在')
    db.transaction(() => {
      if (target.platform_role === 'admin' && body.status === 'disabled' && (db.prepare("SELECT COUNT(*) n FROM users WHERE platform_role='admin' AND status='active'").get() as any).n <= 1) fail(409, '不能禁用最后一位平台管理员')
      db.prepare('UPDATE users SET status=? WHERE id=?').run(body.status, id)
      if (body.status === 'disabled') db.prepare('DELETE FROM user_sessions WHERE user_id=?').run(id)
    })()
    return c.json({ data: { updated: true } })
  })
  app.get('/platform/companies', c => { platform(c); return c.json({ data: db.prepare("SELECT id,name,kind,created_at FROM tenants ORDER BY created_at").all() }) })
  app.post('/platform/companies', async c => {
    platform(c)
    const body = await c.req.json()
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 100 || typeof body.admin_email !== 'string') fail(400, '请输入公司名称和已注册管理员邮箱')
    const admin = db.prepare("SELECT id FROM users WHERE email=? AND status='active'").get(body.admin_email.trim().toLowerCase()) as any
    if (!admin) fail(404, '公司管理员必须是已注册且启用的用户')
    const id = randomUUID(), now = new Date().toISOString()
    db.transaction(() => {
      db.prepare("INSERT INTO tenants(id,name,created_at,kind) VALUES(?,?,?,'company')").run(id, name, now)
      db.prepare("INSERT INTO tenant_memberships VALUES(?,?,'owner',?)").run(id, admin.id, now)
    })()
    return c.json({ data: { id, name } }, 201)
  })
  app.get('/companies/:id/members', c => {
    const id = c.req.param('id'); manager(c, id)
    return c.json({ data: db.prepare('SELECT u.id,u.email,u.status,m.role FROM tenant_memberships m JOIN users u ON m.user_id=u.id WHERE m.tenant_id=?').all(id) })
  })
  app.post('/companies/:id/members', async c => {
    const id = c.req.param('id'), role = manager(c, id), body = await c.req.json()
    if (!['owner','admin','member'].includes(body.role) || (body.role === 'owner' && role !== 'owner')) fail(403, '只有 owner 可以授予 owner 权限')
    if (typeof body.email !== 'string') fail(400, '请输入已注册邮箱')
    const target = db.prepare("SELECT id FROM users WHERE email=? AND status='active'").get(body.email.trim().toLowerCase()) as any
    if (!target) fail(404, '用户未注册或已禁用')
    const existing = db.prepare('SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND user_id=?').get(id, target.id)
    if (existing) fail(409, '用户已经是公司成员，请修改其权限')
    db.prepare('INSERT INTO tenant_memberships VALUES(?,?,?,?)').run(id, target.id, body.role, new Date().toISOString())
    return c.json({ data: { added: true } }, 201)
  })
  async function change(c: any, remove: boolean) {
    const id = c.req.param('id'), targetId = c.req.param('userId'), role = manager(c, id)
    const desired = remove ? null : (await c.req.json()).role
    if (!remove && !['owner','admin','member'].includes(desired)) fail(400, '无效成员权限')
    db.transaction(() => {
      const target = db.prepare('SELECT role FROM tenant_memberships WHERE tenant_id=? AND user_id=?').get(id, targetId) as any
      if (!target) fail(404, '成员不存在')
      if (role !== 'owner' && (target.role === 'owner' || desired === 'owner')) fail(403, '只有 owner 可以管理 owner 权限')
      if (target.role === 'owner' && desired !== 'owner' && (db.prepare("SELECT COUNT(*) n FROM tenant_memberships WHERE tenant_id=? AND role='owner'").get(id) as any).n <= 1) fail(409, '不能移除或降级最后一位 owner')
      if (remove) {
        db.prepare('DELETE FROM tenant_memberships WHERE tenant_id=? AND user_id=?').run(id, targetId)
        db.prepare('DELETE FROM user_sessions WHERE tenant_id=? AND user_id=?').run(id, targetId)
      } else db.prepare('UPDATE tenant_memberships SET role=? WHERE tenant_id=? AND user_id=?').run(desired, id, targetId)
    })()
    return c.json({ data: { updated: true } })
  }
  app.put('/companies/:id/members/:userId', c => change(c, false))
  app.delete('/companies/:id/members/:userId', c => change(c, true))
  return app
}
