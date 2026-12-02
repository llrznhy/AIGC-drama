import { initializeDemo } from '../services/demo-project.js';
import { type Context, Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { asConnection, type Connection } from '../db/connection.js';
import { HTTPException } from 'hono/http-exception';
import { sessionUser, tokenHash } from '../services/auth.js';
export function companyRoutes(dbSource: Connection | Database) {
    const db = asConnection(dbSource);
    const app = new Hono();
    function fail(status: 400 | 403 | 404 | 409, message: string): never { throw new HTTPException(status, { message }); }
    app.use('*', async (c, next) => {
        if (!/^\/api\/v1\/(workspaces|platform|companies)(\/|$)/.test(c.req.path))
            return next();
        const authenticated = await sessionUser(db, getCookie(c, 'huobao_session'));
        if (!authenticated)
            return c.json({ code: 401, message: '请先登录' }, 401);
        if (c.req.path.startsWith('/api/v1/platform/') && authenticated.platform_role !== 'admin')
            return c.json({ code: 403, message: '仅平台管理员可操作' }, 403);
        c.header('Cache-Control', 'no-store');
        await next();
    });
    const user = async (c: Context) => { const value = await sessionUser(db, getCookie(c, 'huobao_session')); if (!value) throw new HTTPException(401, { message: '请先登录' }); return value; };
    const platform = async (c: Context) => {
        if ((await user(c)).platform_role !== 'admin')
            fail(403, '仅平台管理员可操作');
    };
    const company = async (id: string) => await db.get("SELECT id,name,kind,created_at FROM tenants WHERE id=? AND kind='company'", [id]) || fail(404, '公司不存在');
    const manager = async (c: Context, id: string) => {
        await company(id);
        const membership = await db.get('SELECT role FROM tenant_memberships WHERE tenant_id=? AND user_id=?', [id, (await user(c)).id]) as { role: string };
        if (!membership || !['owner', 'admin'].includes(membership.role))
            fail(403, '仅公司 owner/admin 可管理成员');
        return membership.role;
    };
    app.post('/companies/:id/demo', async c => { const id=c.req.param('id'); await manager(c,id); return c.json({data:await initializeDemo(db,id)}); });
    app.get('/workspaces', async (c) => c.json({ data: await db.all(`SELECT t.id,t.name,m.role FROM tenants t JOIN tenant_memberships m ON t.id=m.tenant_id
    WHERE m.user_id=? AND t.kind='company' ORDER BY t.created_at,t.id`, [(await user(c)).id]) }));
    app.post('/workspaces/switch', async (c) => {
        const body = await c.req.json();
        if (typeof body.tenant_id !== 'string')
            return c.json({ code: 400, message: '请选择公司' }, 400);
        await company(body.tenant_id);
        if (!await db.get('SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND user_id=?', [body.tenant_id, (await user(c)).id]))
            fail(403, '你不是该公司成员');
        await db.run('UPDATE user_sessions SET tenant_id=? WHERE token_hash=?', [body.tenant_id, tokenHash(getCookie(c, 'huobao_session')!)]);
        return c.json({ data: { switched: true } });
    });
    app.get('/platform/users', async (c) => {
        await platform(c);
        return c.json({ data: await db.all('SELECT id,email,platform_role,status,created_at FROM users ORDER BY created_at', []) });
    });
    app.put('/platform/users/:id/status', async (c) => {
        await platform(c);
        const body = await c.req.json(), id = c.req.param('id');
        if (!['active', 'disabled'].includes(body.status))
            fail(400, '无效状态');
        if (id === (await user(c)).id && body.status === 'disabled')
            fail(409, '不能禁用当前管理员自身');
        const target = await db.get('SELECT platform_role,status FROM users WHERE id=?', [id]) as {platform_role:string;status:string} | undefined;
        if (!target)
            fail(404, '用户不存在');
        await db.transaction(async () => {
            await db.lock('platform-admins');
            await platform(c);
            if (target.platform_role === 'admin' && body.status === 'disabled' && (await db.get("SELECT COUNT(*) n FROM users WHERE platform_role='admin' AND status='active'", []) as {n:number}).n <= 1)
                fail(409, '不能禁用最后一位平台管理员');
            await db.run('UPDATE users SET status=? WHERE id=?', [body.status, id]);
            if (body.status === 'disabled')
                await db.run('DELETE FROM user_sessions WHERE user_id=?', [id]);
        });
        return c.json({ data: { updated: true } });
    });
    app.get('/platform/companies', async (c) => { await platform(c); return c.json({ data: await db.all("SELECT id,name,kind,created_at FROM tenants ORDER BY created_at", []) }); });
    app.post('/platform/companies', async (c) => {
        await platform(c);
        const body = await c.req.json();
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 100 || typeof body.admin_email !== 'string')
            fail(400, '请输入公司名称和已注册管理员邮箱');
        const admin = await db.get("SELECT id FROM users WHERE email=? AND status='active'", [body.admin_email.trim().toLowerCase()]) as {id:string} | undefined;
        if (!admin)
            fail(404, '公司管理员必须是已注册且启用的用户');
        const id = randomUUID(), now = new Date().toISOString();
        await db.transaction(async () => {
            await db.run("INSERT INTO tenants(id,name,created_at,kind) VALUES(?,?,?,'company')", [id, name, now]);
            await db.run("INSERT INTO tenant_memberships VALUES(?,?,'owner',?)", [id, admin.id, now]);
        });
        return c.json({ data: { id, name } }, 201);
    });
    app.get('/companies/:id/members', async (c) => {
        const id = c.req.param('id');
        await manager(c, id);
        return c.json({ data: await db.all('SELECT u.id,u.email,u.status,m.role FROM tenant_memberships m JOIN users u ON m.user_id=u.id WHERE m.tenant_id=?', [id]) });
    });
    app.post('/companies/:id/members', async (c) => {
        const id = c.req.param('id'), role = await manager(c, id), body = await c.req.json();
        if (!['owner', 'admin', 'member'].includes(body.role) || (body.role === 'owner' && role !== 'owner'))
            fail(403, '只有 owner 可以授予 owner 权限');
        if (typeof body.email !== 'string')
            fail(400, '请输入已注册邮箱');
        const target = await db.get("SELECT id FROM users WHERE email=? AND status='active'", [body.email.trim().toLowerCase()]) as {id:string} | undefined;
        if (!target)
            fail(404, '用户未注册或已禁用');
        await db.transaction(async () => {
            await db.lock('members:' + id);
            const currentRole = await manager(c,id);
            if (body.role === 'owner' && currentRole !== 'owner') fail(403,'仅公司负责人可以授予负责人权限');
            const existing = await db.get('SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND user_id=?', [id, target.id]);
            if (existing)
                fail(409, '用户已经是公司成员，请修改其权限');
            await db.run('INSERT INTO tenant_memberships VALUES(?,?,?,?)', [id, target.id, body.role, new Date().toISOString()]);
        });
        return c.json({ data: { added: true } }, 201);
    });
    async function change(c: Context, remove: boolean) {
        const id = c.req.param('id')!, targetId = c.req.param('userId')!, role = await manager(c, id);
        const desired = remove ? null : (await c.req.json()).role;
        if (!remove && !['owner', 'admin', 'member'].includes(desired))
            fail(400, '无效成员权限');
        await db.transaction(async () => {
            await db.lock('members:' + id);
            const role = await manager(c, id);
            const target = await db.get('SELECT role FROM tenant_memberships WHERE tenant_id=? AND user_id=?', [id, targetId]) as {role:string} | undefined;
            if (!target)
                fail(404, '成员不存在');
            if (role !== 'owner' && (target.role === 'owner' || desired === 'owner'))
                fail(403, '只有 owner 可以管理 owner 权限');
            if (target.role === 'owner' && desired !== 'owner' && (await db.get("SELECT COUNT(*) n FROM tenant_memberships WHERE tenant_id=? AND role='owner'", [id]) as {n:number}).n <= 1)
                fail(409, '不能移除或降级最后一位 owner');
            if (remove) {
                await db.run('DELETE FROM tenant_memberships WHERE tenant_id=? AND user_id=?', [id, targetId]);
                await db.run('DELETE FROM user_sessions WHERE tenant_id=? AND user_id=?', [id, targetId]);
            }
            else
                await db.run('UPDATE tenant_memberships SET role=? WHERE tenant_id=? AND user_id=?', [desired, id, targetId]);
        });
        return c.json({ data: { updated: true } });
    }
    app.put('/companies/:id/members/:userId', c => change(c, false));
    app.delete('/companies/:id/members/:userId', c => change(c, true));
    return app;
}
