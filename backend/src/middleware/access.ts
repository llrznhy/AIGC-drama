import type { Hono } from 'hono'
import type { Database } from 'better-sqlite3'
import { asConnection, type Connection } from '../db/connection.js';
import { bodyLimit } from 'hono/body-limit'
import { getCookie } from 'hono/cookie'
import { authRoutes, csrf } from '../routes/auth.js'
import { companyRoutes } from '../routes/companies.js'
import { sessionUser } from '../services/auth.js'
import { tenantContext } from '../services/tenant-context.js'
import { verifyMediaSignature } from '../services/media-signatures.js'
import { absoluteMediaPath } from '../utils/tenant-media.js'
import { ownedId, validateResourceInput } from './resource-input.js'

export function installAccess(app: Hono, dbSource: Connection | Database) {
  const db = asConnection(dbSource);
    app.use('/api/*', async (c, next) => { c.header('Cache-Control', 'private, no-store'); await next() })
  app.use('/api/v1/auth/*', bodyLimit({ maxSize: 4096 }))
  app.use('/api/*', csrf)
  app.route('/api/v1/auth', authRoutes(db))
  app.route('/api/v1', companyRoutes(db))
  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/v1/health' && c.req.method === 'GET') return next()
    const user = await sessionUser(db, getCookie(c, 'huobao_session'))
    if (!user) return c.json({ code: 401, message: '请先登录' }, 401)
    const path = c.req.path.slice('/api/v1/'.length)
    const platform = /^(storage|server-update|prompts|skills)(\/|$)/.test(path) ||
      /^(style-presets|ai-providers|settings)(\/|$)/.test(path) && !['GET','HEAD'].includes(c.req.method)
    if (platform) {
      if (user.platform_role !== 'admin') return c.json({ code: 403, message: '仅平台管理员可操作' }, 403)
      return next()
    }
    if (!user.tenant_id) return c.json({ code: 403, message: '等待加入公司或请选择公司' }, 403)
    if (path.startsWith('ai-configs') && !['GET','HEAD'].includes(c.req.method) && !['owner','admin'].includes(user.tenant_role || '')) return c.json({ code: 403, message: '仅公司管理员可修改或测试模型配置' }, 403)
    const tenant = user.tenant_id
    ;(c as any).set('businessTenant', tenant)
    return tenantContext.run({ tenantId: tenant, userId: user.id, validate: async () => {
      const current = await sessionUser(db, getCookie(c, 'huobao_session'))
      return current?.tenant_id === tenant
    } }, async () => {
      const resource = path.match(/^(dramas|episodes|characters|scenes|props|storyboards|tasks|ai-configs)\/(\d+)(?:\/|$)/)
      if (resource) await ownedId(db, ({ tasks: 'sys_task', 'ai-configs': 'ai_service_configs' } as any)[resource[1]] || resource[1], resource[2], tenant)
      const merge = path.match(/^merge\/episodes\/(\d+)/)
      if (merge) await ownedId(db, 'episodes', merge[1], tenant)
      await validateResourceInput(db, c.req.query(), tenant)
      if (c.req.header('content-type')?.includes('application/json') && !['GET','HEAD'].includes(c.req.method)) {
        const text = await c.req.raw.clone().text()
        if (text.trim()) {
          let body: unknown
          try { body = JSON.parse(text) } catch { return c.json({ code: 400, message: '请求 JSON 格式不正确' }, 400) }
          await validateResourceInput(db, body, tenant)
        }
      }
      await next()
    })
  })
  app.use('/static/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    if (!['GET','HEAD'].includes(c.req.method)) return c.json({ code: 405, message: '不支持此方法' }, 405)
    const signedTenant = await verifyMediaSignature(db, new URL(c.req.url))
    const user = await sessionUser(db, getCookie(c, 'huobao_session'))
    const tenant = signedTenant || user?.tenant_id
    if (!tenant) return c.json({ code: user ? 403 : 401, message: '媒体访问未授权' }, user ? 403 : 401)
    await tenantContext.run({ tenantId: tenant }, async () => {
      absoluteMediaPath(new URL(c.req.url).pathname)
      await next()
    })
  })
}
