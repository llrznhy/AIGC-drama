import type { Database } from 'better-sqlite3'

export const AUTH_VERSION = 1
export function migrateAuth(db: Database) {
  db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS auth_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`)
    if (db.prepare('SELECT 1 FROM auth_migrations WHERE version = ?').get(AUTH_VERSION)) return
    db.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
        platform_role TEXT NOT NULL DEFAULT 'user' CHECK(platform_role IN ('user','admin')),
        status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL
      );
      CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE tenant_memberships (
        tenant_id TEXT NOT NULL REFERENCES tenants(id), user_id TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL CHECK(role IN ('owner','admin','member')), created_at TEXT NOT NULL,
        PRIMARY KEY(tenant_id,user_id)
      );
      CREATE TABLE user_sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
        tenant_id TEXT NOT NULL REFERENCES tenants(id), expires_at INTEGER NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX user_sessions_user ON user_sessions(user_id);
      CREATE INDEX user_sessions_expiry ON user_sessions(expires_at);
    `)
    db.prepare('INSERT INTO auth_migrations VALUES (?,?)').run(AUTH_VERSION, new Date().toISOString())
  })()
}

export function requireAuthMigration(db: Database) {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='auth_migrations'").get()
  if (!table || !db.prepare('SELECT 1 FROM auth_migrations WHERE version=?').get(AUTH_VERSION)) {
    throw new Error('认证数据库尚未迁移。请先备份并执行 auth-db migrate；服务不会自动迁移。')
  }
}
