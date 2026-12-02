import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { Hono } from 'hono'
import { authRoutes, adminOnly, csrf } from '../src/routes/auth.js'
import { migrateAuth, requireAuthMigration } from '../src/db/auth-migrations.js'
import { createAccount, tokenHash } from '../src/services/auth.js'
import { requestLogger, errorHandler } from '../src/middleware/logger.js'
import { rememberSecret, redactSecrets } from '../src/utils/secrets.js'

test('增量迁移、注册会话、CSRF 与管理员业务边界', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'huobao-auth-'))
  const db = new Database(path.join(dir, 'test.sqlite3'))
  try {
    db.exec("CREATE TABLE dramas(id INTEGER PRIMARY KEY, title TEXT); INSERT INTO dramas VALUES(42,'历史项目')")
    assert.throws(() => requireAuthMigration(db))
    migrateAuth(db); migrateAuth(db); requireAuthMigration(db)
    assert.deepEqual(db.prepare('SELECT * FROM dramas').all(), [{ id: 42, title: '历史项目' }])
    assert.equal((db.prepare('SELECT count(*) n FROM auth_migrations').get() as any).n, 1)
    await createAccount(db, 'admin@example.test', 'admin-test-password', 'admin')
    const app = new Hono()
    app.use('*', errorHandler)
    app.use('/api/*', csrf)
    app.route('/api/v1/auth', authRoutes(db))
    app.use('/api/*', (c, next) => c.req.path === '/api/v1/health' ? next() : adminOnly(db)(c, next))
    app.use('/static/*', adminOnly(db))
    app.get('/api/v1/health', c => c.json({ status: 'ok' }))
    app.get('/api/v1/dramas', c => c.json(db.prepare('SELECT * FROM dramas').all()))
    app.get('/api/v1/ai-configs', c => c.json({ protected: true }))
    app.post('/api/v1/settings', c => c.json({ protected: true }))
    app.get('/static/history.png', c => c.text('private media'))
    const request = (url: string, method = 'GET', body?: any, cookie?: string, origin = 'http://localhost:3013') => app.request(`http://localhost:5679${url}`, {
      method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
    })
    for (const url of ['/api/v1/dramas', '/api/v1/ai-configs', '/static/history.png']) assert.equal((await request(url)).status, 401)
    assert.equal((await request('/api/v1/health')).status, 200)
    assert.equal((await request('/api/v1/auth/register', 'POST', { email: 'bad', password: 'x' })).status, 400)
    const account = { email: 'User@Example.test', password: 'Regular-test-password-29!', platform_role: 'admin' }
    assert.equal((await request('/api/v1/auth/register', 'POST', account)).status, 201)
    assert.equal((await request('/api/v1/auth/register', 'POST', account)).status, 409)
    assert.equal((await request('/api/v1/auth/login', 'POST', { ...account, password: 'incorrect-password' })).status, 401)
    const login = await request('/api/v1/auth/login', 'POST', account)
    assert.equal(login.status, 200)
    assert.match(login.headers.get('set-cookie')!, /HttpOnly/i)
    assert.match(login.headers.get('set-cookie')!, /SameSite=Lax/i)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    const token = cookie.split('=')[1]
    assert.ok(db.prepare('SELECT 1 FROM user_sessions WHERE token_hash=?').get(tokenHash(token)))
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM user_sessions').all()).includes(token))
    const me = await (await request('/api/v1/auth/me', 'GET', undefined, cookie)).json() as any
    assert.equal(me.data.platform_role, 'user'); assert.ok(!JSON.stringify(me).includes('password'))
    assert.equal((db.prepare('SELECT role FROM tenant_memberships WHERE user_id=?').get(me.data.id) as any).role, 'owner')
    for (const url of ['/api/v1/dramas', '/api/v1/ai-configs', '/static/history.png']) assert.equal((await request(url, 'GET', undefined, cookie)).status, 403)
    assert.equal((await request('/api/v1/settings', 'POST', {}, cookie)).status, 403)
    assert.equal((await request('/api/v1/auth/logout', 'POST', {}, cookie, 'https://evil.test')).status, 403)
    assert.equal((await app.request('http://localhost:5679/api/v1/auth/logout', { method: 'POST', headers: { Cookie: cookie } })).status, 403)
    assert.equal((await request('/api/v1/auth/logout', 'POST', {}, cookie)).status, 200)
    assert.equal((await request('/api/v1/auth/me', 'GET', undefined, cookie)).status, 401)
    const httpsLogin = await app.request('https://localhost/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' }, body: JSON.stringify(account) })
    assert.match(httpsLogin.headers.get('set-cookie')!, /Secure/)
    const adminLogin = await request('/api/v1/auth/login', 'POST', { email: 'admin@example.test', password: 'admin-test-password' })
    const adminCookie = adminLogin.headers.get('set-cookie')!.split(';')[0]
    for (const url of ['/api/v1/dramas', '/api/v1/ai-configs', '/static/history.png']) assert.equal((await request(url, 'GET', undefined, adminCookie)).status, 200)
    assert.equal((await request('/api/v1/settings', 'POST', {}, adminCookie)).status, 200)
    db.prepare('UPDATE user_sessions SET expires_at=0').run()
    assert.equal((await request('/api/v1/dramas', 'GET', undefined, adminCookie)).status, 401)
    // Electron 同源动态端口。
    assert.equal((await app.request('http://127.0.0.1:49152/api/v1/auth/login', { method: 'POST', headers: { Origin: 'http://127.0.0.1:49152', 'Content-Type': 'application/json' }, body: JSON.stringify(account) })).status, 200)
    for (let i = 0; i < 21; i++) await request('/api/v1/auth/login', 'POST', {})
    assert.equal((await request('/api/v1/auth/login', 'POST', account)).status, 429)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('请求日志不记录请求体、Cookie 和凭证', async () => {
  rememberSecret('synthetic-model-key')
  assert.ok(!JSON.stringify(redactSecrets({ message: 'upstream echoed synthetic-model-key', password: 'private', Cookie: 'session-value' })).match(/synthetic-model-key|private|session-value/))
  const app = new Hono()
  app.use('*', requestLogger)
  app.post('/login', c => c.text('ok'))
  const logs: string[] = [], original = console.log
  console.log = (...values) => { logs.push(values.join(' ')) }
  try {
    await app.request('http://localhost/login', { method: 'POST', headers: { Cookie: 'secret-cookie' }, body: JSON.stringify({ password: 'secret-password', api_key: 'secret-key' }) })
    for (const secret of ['secret-cookie', 'secret-password', 'secret-key']) assert.ok(!logs.join('').includes(secret))
  } finally { console.log = original }
})
