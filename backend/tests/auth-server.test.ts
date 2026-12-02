import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import Database from 'better-sqlite3'
import { migrateAuth } from '../src/db/auth-migrations.js'
import { initSqliteSchema } from '../src/db/sqlite-schema.js'
import { migrateTenants } from '../src/db/tenant-migrations.js'
import { createAccount } from '../src/services/auth.js'

test('真实 Hono 服务使用临时库：管理员页面/API/媒体与普通用户边界', { timeout: 30000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'huobao-auth-server-'))
  const file = path.join(dir, 'test.sqlite3')
  const db = new Database(file)
  migrateAuth(db)
  await createAccount(db, 'admin@example.test', 'admin-test-password', 'admin')
  initSqliteSchema(db)
  migrateTenants(db)
  db.close()
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/auth-db.ts', 'migrate', file], { stdio: 'pipe' })
  const backupFile = path.join(dir, 'backup.sqlite3')
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/auth-db.ts', 'backup', file, backupFile], { stdio: 'pipe' })
  const backup = new Database(backupFile, { readonly: true })
  assert.equal((backup.prepare('SELECT COUNT(*) n FROM users').get() as any).n, 1)
  backup.close()
  mkdirSync(path.join(dir, 'static')); mkdirSync(path.join(dir, 'frontend'))
  writeFileSync(path.join(dir, 'static', 'private.txt'), 'private-media')
  writeFileSync(path.join(dir, 'frontend', 'index.html'), '<html>frontend fixture</html>')
  const listener = createServer()
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve))
  const port = (listener.address() as any).port
  await new Promise<void>(resolve => listener.close(() => resolve()))
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { cwd: process.cwd(), env: {
    ...process.env, SQLITE_PATH: file, HUOBAO_DATA_DIR: dir, FRONTEND_DIST: path.join(dir, 'frontend'),
    DOTENV_CONFIG_PATH: path.join(dir, 'no-env-file'), MYSQL_AUTO_IMPORT: 'false', PORT: String(port),
  }, stdio: 'ignore' })
  const base = `http://127.0.0.1:${port}`
  const req = (url: string, method = 'GET', body?: any, cookie?: string) => fetch(base + url, { method, headers: {
    Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}),
  }, body: body === undefined ? undefined : JSON.stringify(body) })
  try {
    let ready = false
    for (let i = 0; i < 100; i++) {
      try { ready = (await req('/api/v1/health')).ok } catch { /* waiting */ }
      if (ready) break
      if (child.exitCode !== null) throw new Error('临时服务提前退出')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(ready)
    assert.equal((await req('/api/v1/dramas')).status, 401)
    assert.equal((await req('/static/private.txt')).status, 401)
    const login = await req('/api/v1/auth/login', 'POST', { email: 'admin@example.test', password: 'admin-test-password' })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    assert.equal((await req('/')).status, 200)
    assert.equal((await req('/api/v1/dramas', 'GET', undefined, cookie)).status, 200)
    assert.equal((await req('/api/v1/ai-configs', 'GET', undefined, cookie)).status, 200)
    const configResponse = await req('/api/v1/ai-configs', 'POST', {
      service_type: 'text', provider: 'openai', name: '测试配置', base_url: 'https://example.invalid',
      api_key: 'synthetic-model-key-123', model: ['test-model'],
    }, cookie)
    assert.equal(configResponse.status, 201)
    const config = await configResponse.json() as any
    assert.equal(config.data.has_api_key, true)
    assert.ok(!JSON.stringify(config).includes('synthetic-model-key-123'))
    await req(`/api/v1/ai-configs/${config.data.id}`, 'PUT', { api_key: '', name: '保留密钥' }, cookie)
    const check = new Database(file, { readonly: true })
    assert.equal((check.prepare('SELECT api_key FROM ai_service_configs WHERE id=?').get(config.data.id) as any).api_key, 'synthetic-model-key-123')
    check.close()
    const media = await req('/static/private.txt', 'GET', undefined, cookie)
    assert.equal(media.status, 200); assert.match(media.headers.get('cache-control')!, /no-store/)
    const account = { email: 'regular@example.test', password: 'Regular-test-password-29!' }
    assert.equal((await req('/api/v1/auth/register', 'POST', account)).status, 201)
    const regularLogin = await req('/api/v1/auth/login', 'POST', account)
    const regular = regularLogin.headers.get('set-cookie')!.split(';')[0]
    for (const url of ['/api/v1/dramas', '/api/v1/ai-configs', '/static/private.txt', '/api/v1/server-update/state']) assert.equal((await req(url, 'GET', undefined, regular)).status, 403)
    assert.equal((await req('/api/v1/auth/logout', 'POST', {}, cookie)).status, 200)
    assert.equal((await req('/api/v1/dramas', 'GET', undefined, cookie)).status, 401)
  } finally {
    child.kill()
    if (child.exitCode === null) await new Promise(resolve => child.once('exit', resolve))
    rmSync(dir, { recursive: true, force: true })
  }
})
