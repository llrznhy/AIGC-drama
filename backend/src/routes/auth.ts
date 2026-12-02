import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Database } from 'better-sqlite3'
import { asConnection, type Connection } from '../db/connection.js';
import type { MiddlewareHandler } from 'hono'
import { credentials, createAccount, hashPassword, verifyPassword, newSession, sessionUser, tokenHash, SESSION_TTL } from '../services/auth.js'
import { csrfOriginAllowed, loginClientAddress, secureSessionCookie } from '../services/public-origin.js'
import { accountCredentials } from '../services/auth.js'
import { PasswordPolicyError, passwordMessage } from '../services/password-policy.js'

export const COOKIE = 'huobao_session'
// 开发代理保持浏览器原始 Origin；Electron 使用后端自身的 127.0.0.1 动态端口。
export const csrf: MiddlewareHandler = async (c, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next()
  if (!csrfOriginAllowed(c)) {
    return c.json({ code: 403, message: '请求来源校验失败' }, 403)
  }
  await next()
}
export function adminOnly(dbSource: Connection | Database): MiddlewareHandler {
  const db = asConnection(dbSource);
    return async (c, next) => {
    const user = await sessionUser(db, getCookie(c, COOKIE))
    if (!user) return c.json({ code: 401, message: '请先登录' }, 401)
    if (user.platform_role !== 'admin') return c.json({ code: 403, message: '工作空间暂未开放' }, 403)
    await next()
  }
}
export function authRoutes(dbSource: Connection | Database) {
  const db = asConnection(dbSource);
    const app = new Hono()
  const buckets = new Map<string, { count: number; until: number }>()
  const dummy = hashPassword('dummy-password-for-timing')
  app.use('*', async (c, next) => { c.header('Cache-Control', 'no-store'); await next() })
  app.use('*', async (c, next) => {
    if (!['/login', '/register'].some(p => c.req.path.endsWith(p)) || c.req.method !== 'POST') return next()
    // 不信任可伪造的 X-Forwarded-For；本地 Nuxt 代理共享限流额度。
    let ip = 'local'
    try { ip = getConnInfo(c).remote.address || ip } catch { /* in-process tests */ }
    ip = loginClientAddress(c, ip)
    const now = Date.now()
    for (const [key, value] of buckets) if (value.until <= now) buckets.delete(key)
    const bucket = buckets.get(ip) || { count: 0, until: now + 15 * 60000 }
    if (buckets.size >= 10000 && !buckets.has(ip)) return c.json({ code: 429, message: '请稍后再试' }, 429)
    buckets.set(ip, bucket)
    if (++bucket.count > 20) { c.header('Retry-After', '900'); return c.json({ code: 429, message: '尝试过于频繁，请稍后再试' }, 429) }
    await next()
  })
  app.post('/register', async (c ) => {
    let value
    try { value = accountCredentials(await c.req.json()) } catch (error) { return c.json({ code: 400, message: error instanceof PasswordPolicyError ? passwordMessage(error.issue, c.req.header('accept-language') || 'zh') : '请输入有效邮箱和密码' }, 400) }
    try { await createAccount(db, value.email, value.password) }
    catch (e: unknown) {
      if (e&& typeof e === 'object' && 'code' in e && ['SQLITE_CONSTRAINT_UNIQUE','23505'].includes(String(e.code) ))
                return c.json({ code: 409, message: '该邮箱已注册' }, 409)
      throw e
    }
    return c.json({ code: 201, data: { message: '账号已创建，请登录' } }, 201)
  })
  app.post('/login', async (c ) => {
    let value
    try { value = credentials(await c.req.json()) } catch (error) { return c.json({ code: 400, message: error instanceof PasswordPolicyError ? passwordMessage(error.issue,c.req.header('accept-language') || 'zh') : '登录信息格式不正确' }, 400) }
    const user = await db.get('SELECT id,password_hash,status FROM users WHERE email=?', [value.email]) as any
    const valid = await verifyPassword(value.password, user?.password_hash || await dummy)
    if (!user || !valid || user.status !== 'active') return c.json({ code: 401, message: '邮箱或密码错误' }, 401)
    const old = getCookie(c, COOKIE)
    if (old) await db.run('DELETE FROM user_sessions WHERE token_hash=?', [tokenHash(old)])
    setCookie(c, COOKIE, await newSession(db, user.id), { httpOnly: true, sameSite: 'Lax', secure: secureSessionCookie(c), path: '/', maxAge: SESSION_TTL })
    return c.json({ code: 200, data: { message: '登录成功' } })
  })
  app.get('/me', async (c ) => {
    const user = await sessionUser(db, getCookie(c, COOKIE))
    if (!user) return c.json({ code: 401, message: '请先登录' }, 401)
    return c.json({ code: 200, data: user })
  })
  app.post('/logout', async (c ) => {
    const token = getCookie(c, COOKIE)
    if (token) await db.run('DELETE FROM user_sessions WHERE token_hash=?', [tokenHash(token)])
    setCookie(c, COOKIE, '', { httpOnly: true, sameSite: 'Lax', secure: secureSessionCookie(c), path: '/', maxAge: 0 })
    return c.json({ code: 200, data: { message: '已退出' } })
  })
  return app
}
