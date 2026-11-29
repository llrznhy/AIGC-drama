import { randomBytes, randomUUID, createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { HISTORY_TENANT } from '../db/tenant-migrations.js'

const scrypt = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) => {
  scryptCallback(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key))
})
export const SESSION_TTL = 7 * 24 * 60 * 60
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')
export function credentials(input: any) {
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
  const password = input?.password
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 256) {
    throw new Error('请输入有效邮箱和 12 位以上、最多 256 字节的密码')
  }
  return { email, password }
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const key = await scrypt(password, salt)
  return `scrypt:${salt}:${key.toString('hex')}`
}
export async function verifyPassword(password: string, stored: string) {
  const [, salt, hex] = stored.split(':')
  const actual = await scrypt(password, salt)
  const expected = Buffer.from(hex, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
export async function createAccount(db: Database, email: string, password: string, role: 'user' | 'admin' = 'user') {
  const hash = await hashPassword(password)
  const userId = randomUUID(), tenantId = randomUUID(), now = new Date().toISOString()
  db.transaction(() => {
    db.prepare('INSERT INTO users (id,email,password_hash,platform_role,created_at) VALUES (?,?,?,?,?)').run(userId, email, hash, role, now)
    if (companyMode(db)) {
      if (role === 'admin') db.prepare('INSERT INTO tenant_memberships VALUES (?,?,?,?)').run(HISTORY_TENANT, userId, 'owner', now)
    } else {
      db.prepare('INSERT INTO tenants VALUES (?,?,?)').run(tenantId, role === 'admin' ? '历史业务管理' : '个人工作空间', now)
      db.prepare('INSERT INTO tenant_memberships VALUES (?,?,?,?)').run(tenantId, userId, 'owner', now)
    }
  })()
  return userId
}
export function newSession(db: Database, userId: string) {
  const tenant = companyMode(db)
    ? db.prepare("SELECT m.tenant_id FROM tenant_memberships m JOIN tenants t ON m.tenant_id=t.id WHERE m.user_id=? AND t.kind='company' ORDER BY t.created_at,t.id LIMIT 1").get(userId) as any
    : db.prepare('SELECT tenant_id FROM tenant_memberships WHERE user_id=? LIMIT 1').get(userId) as any
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM user_sessions WHERE expires_at <= ?').run(Date.now())
  db.prepare('INSERT INTO user_sessions VALUES (?,?,?,?,?)').run(tokenHash(token), userId, tenant?.tenant_id || 'waiting-room', Date.now() + SESSION_TTL * 1000, new Date().toISOString())
  return token
}
export function sessionUser(db: Database, token?: string) {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  const user = db.prepare(`SELECT u.id,u.email,u.platform_role,s.tenant_id FROM user_sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.status='active'`).get(tokenHash(token), Date.now()) as
    { id: string; email: string; platform_role: string; tenant_id: string | null; tenant_role?: string } | undefined
  if (user && companyMode(db)) {
    const membership = db.prepare("SELECT m.role FROM tenant_memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.tenant_id=? AND t.kind='company'").get(user.id, user.tenant_id) as any
    user.tenant_role = membership?.role
    if (!membership) user.tenant_id = null
  }
  return user
}
function companyMode(db: Database) {
  return Boolean(db.prepare('SELECT 1 FROM auth_migrations WHERE version=2').get())
}
