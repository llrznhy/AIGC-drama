import type { Database } from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import { requireAuthMigration } from './auth-migrations.js'

export const HISTORY_TENANT = 'history-company'
// 每一个可独立查询的业务/关联表均有归属；另外三张表为全局公共预设与平台设置。
export const TENANT_TABLES = ['dramas','episodes','characters','scenes','props','storyboards',
  'episode_characters','episode_scenes','episode_props','storyboard_characters','storyboard_props',
  'ai_service_configs','sys_task','video_merges','assets'] as const
export const tenantReferences: Record<string, Record<string, string>> = {
  episodes: { drama_id: 'dramas', image_config_id: 'ai_service_configs', video_config_id: 'ai_service_configs' },
  characters: { drama_id: 'dramas' }, scenes: { drama_id: 'dramas', episode_id: 'episodes' }, props: { drama_id: 'dramas' },
  storyboards: { episode_id: 'episodes', scene_id: 'scenes' },
  episode_characters: { episode_id: 'episodes', character_id: 'characters' },
  episode_scenes: { episode_id: 'episodes', scene_id: 'scenes' }, episode_props: { episode_id: 'episodes', prop_id: 'props' },
  storyboard_characters: { storyboard_id: 'storyboards', character_id: 'characters' },
  storyboard_props: { storyboard_id: 'storyboards', prop_id: 'props' },
  sys_task: { config_id: 'ai_service_configs', drama_id: 'dramas', storyboard_id: 'storyboards', character_id: 'characters', scene_id: 'scenes', prop_id: 'props' },
  video_merges: { episode_id: 'episodes', drama_id: 'dramas' },
  assets: { drama_id: 'dramas', episode_id: 'episodes', storyboard_id: 'storyboards', image_gen_id: 'sys_task', video_gen_id: 'sys_task' },
}
export function migrateTenants(db: Database) {
  requireAuthMigration(db)
  if (db.prepare('SELECT 1 FROM auth_migrations WHERE version=2').get()) return
  // 不替用户补建业务库；必须对已初始化过的第一阶段库执行。
  for (const table of TENANT_TABLES) if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) throw new Error('业务表缺失，请先初始化测试副本或核对数据库路径')
  db.transaction(() => {
    db.exec("ALTER TABLE tenants ADD COLUMN kind TEXT NOT NULL DEFAULT 'legacy_personal'")
    db.prepare('INSERT INTO tenants(id,name,created_at,kind) VALUES(?,?,?,?)').run(HISTORY_TENANT, '默认历史公司', new Date().toISOString(), 'company')
    db.prepare('INSERT INTO tenants(id,name,created_at,kind) VALUES(?,?,?,?)').run('waiting-room', '等待加入公司', new Date().toISOString(), 'system')
    // 保留个人租户及其成员关系，不改归属；仅额外给现有平台管理员加入历史公司。
    db.prepare(`INSERT INTO tenant_memberships(tenant_id,user_id,role,created_at)
      SELECT ?,id,'owner',? FROM users WHERE platform_role='admin'`).run(HISTORY_TENANT, new Date().toISOString())
    db.exec(`UPDATE user_sessions SET tenant_id='${HISTORY_TENANT}' WHERE user_id IN (SELECT id FROM users WHERE platform_role='admin')`)
    for (const table of TENANT_TABLES) {
      db.exec(`ALTER TABLE "${table}" ADD COLUMN tenant_id TEXT REFERENCES tenants(id)`)
      db.prepare(`UPDATE "${table}" SET tenant_id=?`).run(HISTORY_TENANT)
      db.exec(`CREATE INDEX "idx_${table}_tenant" ON "${table}"(tenant_id)`)
      for (const operation of ['INSERT','UPDATE']) {
        const checks = [`SELECT CASE WHEN NEW.tenant_id IS NULL OR NOT EXISTS(SELECT 1 FROM tenants WHERE id=NEW.tenant_id AND kind='company') THEN RAISE(ABORT,'invalid tenant') END;`]
        if (operation === 'UPDATE') checks.push("SELECT CASE WHEN NEW.tenant_id IS NOT OLD.tenant_id THEN RAISE(ABORT,'immutable tenant') END;")
        for (const [column, parent] of Object.entries(tenantReferences[table] || {})) checks.push(
          `SELECT CASE WHEN ${operation === 'UPDATE' ? `NEW."${column}" IS NOT OLD."${column}" AND ` : ''}NEW."${column}" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "${parent}" WHERE id=NEW."${column}" AND tenant_id=NEW.tenant_id) THEN RAISE(ABORT,'cross tenant reference') END;`)
        db.exec(`CREATE TRIGGER "guard_${table}_${operation}" BEFORE ${operation} ON "${table}" BEGIN ${checks.join('\n')} END`)
      }
    }
    db.exec('CREATE TABLE tenant_security (name TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.prepare('INSERT INTO tenant_security VALUES (?,?)').run('media-signing-key', randomBytes(32).toString('hex'))
    db.prepare('INSERT INTO auth_migrations VALUES(2,?)').run(new Date().toISOString())
  })()
}
export function requireTenantMigration(db: Database) {
  requireAuthMigration(db)
  if (!db.prepare('SELECT 1 FROM auth_migrations WHERE version=2').get()) throw new Error('公司租户数据库尚未迁移，请先备份并执行 tenant-db migrate；服务不会自动迁移')
}
