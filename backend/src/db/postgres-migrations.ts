import { postgresV1 } from './migrations/postgres-v1.js'
import { isTable } from 'drizzle-orm'
import { stylePresetSeeds } from './sqlite-schema.js'
import { createHash, randomBytes } from 'node:crypto'
import * as schema from './schema.js'
import { HISTORY_TENANT } from './tenant-migrations.js'
import type { Connection } from './connection.js'

export const applicationTables = Object.values(schema).filter(isTable)
export const postgresVersion = 1
export const postgresStatements = () => [...postgresV1]
const checksum = () => createHash('sha256').update(postgresStatements().join('\n')).digest('hex')
export async function migratePostgres(db: Connection) {
  if (db.driver !== 'postgres') throw new Error('此迁移只用于 PostgreSQL')
  await db.transaction(async tx => {
    await tx.lock('schema-migration')
    await tx.exec('CREATE TABLE IF NOT EXISTS postgres_migrations(version bigint PRIMARY KEY,checksum text NOT NULL,applied_at text NOT NULL)')
    const existing = await tx.get<{ checksum: string }>('SELECT checksum FROM postgres_migrations WHERE version=?',[postgresVersion])
    if (existing) { if (existing.checksum !== checksum()) throw new Error('迁移校验和不一致'); return }
    for (const statement of postgresStatements()) await tx.exec(statement)
    await tx.run('INSERT INTO postgres_migrations VALUES(?,?,?)',[postgresVersion,checksum(),new Date().toISOString()])
  })
}
export async function requirePostgresMigration(db: Connection) {
  const table = await db.get<{ present: string | null }>("SELECT to_regclass('public.postgres_migrations')::text AS present")
  if (!table?.present) throw new Error('PostgreSQL 尚未迁移，请显式执行 pg-db migrate；未回退 SQLite')
  const version = await db.get<{checksum:string}>('SELECT checksum FROM postgres_migrations WHERE version=?',[postgresVersion])
  if (!version || version.checksum !== checksum()) throw new Error('PostgreSQL 迁移版本或校验和不正确；未回退 SQLite')
}
export async function seedPostgres(db: Connection) {
  await db.transaction(async tx => {
    const now = new Date().toISOString()
    await tx.run("INSERT INTO tenants(id,name,kind,created_at) VALUES(?,?,'company',?) ON CONFLICT DO NOTHING",[HISTORY_TENANT,'默认历史公司',now])
    await tx.run("INSERT INTO tenants(id,name,kind,created_at) VALUES('waiting-room',?,'system',?) ON CONFLICT DO NOTHING",['等待加入公司',now])
    await tx.run("INSERT INTO tenant_security VALUES('media-signing-key',?) ON CONFLICT DO NOTHING",[randomBytes(32).toString('hex')])
    for (const preset of stylePresetSeeds) await tx.run('INSERT INTO style_presets(name,value,prompt,description,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(value) DO NOTHING',[preset.name,preset.value,preset.prompt,preset.description,preset.sortOrder,now,now])
    for (const version of [1,2]) await tx.run('INSERT INTO auth_migrations VALUES(?,?) ON CONFLICT DO NOTHING',[version,now])
  })
}
