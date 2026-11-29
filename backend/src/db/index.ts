import 'dotenv/config'
import path from 'path'
import { fileURLToPath } from 'url'
import Database from 'better-sqlite3'
import * as schema from './schema.js'
import { requireTenantMigration } from './tenant-migrations.js'
import { asConnection, postgresConnection, type Connection } from './connection.js'
import { requirePostgresMigration } from './postgres-migrations.js'
import { BusinessDatabase } from './business.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// src/db → 上三级为仓库根（与 utils/paths.ts 的推断层级一致）
const repoRoot = path.resolve(__dirname, '../../..')

// 桌面版由 Electron 主进程注入 SQLITE_PATH（userData 下）；dev 默认仓库根 data/
// 注意：勿沿用旧文件名 huobao_drama.db —— 那是早期 SQLite 时代的遗留库，表名重叠但列不同
export const dbPath = process.env.SQLITE_PATH || path.join(repoRoot, 'data', 'huobao.sqlite3')
const driver = process.env.DB_DRIVER || 'sqlite'
if (driver !== 'sqlite' && driver !== 'postgres') throw new Error('DB_DRIVER 仅支持 sqlite 或 postgres')
let database: Connection
if (driver === 'sqlite') {
  const local = new Database(dbPath, { fileMustExist: true })
  try { requireTenantMigration(local) } catch (error) { local.close(); throw error }
  local.pragma('foreign_keys = ON'); local.pragma('journal_mode = WAL'); local.pragma('busy_timeout = 5000'); local.pragma('synchronous = NORMAL')
  database = asConnection(local)
} else {
  if (!process.env.POSTGRES_URL) throw new Error('DB_DRIVER=postgres 时必须提供 POSTGRES_URL；未回退 SQLite')
  database = await postgresConnection(process.env.POSTGRES_URL)
  try {
    await requirePostgresMigration(database)
    if (!await database.get('SELECT 1 FROM auth_migrations WHERE version=2') || !await database.get("SELECT 1 FROM tenant_security WHERE name='media-signing-key'")) throw new Error('PostgreSQL 尚未初始化；请显式导入 SQLite 备份，或对新空环境执行 pg-db init-empty；未回退 SQLite')
  } catch (error) { await database.close(); throw error }
}
export { database, database as sqlite }

// 公司模式仅允许显式增量迁移，启动不再执行种子维护或旧 MySQL 导入。

/** better-sqlite3 的 lastInsertRowid 可能是 bigint，统一转 number */
export function getInsertId(result: unknown) {
  const res = result as { lastInsertRowid?: number | bigint } | undefined
  if (res?.lastInsertRowid === undefined || res.lastInsertRowid === null) {
    throw new Error('数据库插入未返回主键')
  }
  return Number(res.lastInsertRowid)
}

export const db = new BusinessDatabase(database)
export { schema }
export type DB = typeof db
