import { test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { migrateAuth } from '../src/db/auth-migrations.js'
import { initSqliteSchema } from '../src/db/sqlite-schema.js'
import { migrateTenants, HISTORY_TENANT, TENANT_TABLES } from '../src/db/tenant-migrations.js'

test('历史数据副本迁移保留原项目、模型配置、任务及媒体字节，源库不迁移', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'huobao-history-fixture-'))
  const original = new Database(path.join(dir, 'original.sqlite3'))
  let copy: Database.Database | undefined
  try {
    migrateAuth(original); initSqliteSchema(original)
    const ts = new Date().toISOString()
    original.prepare('INSERT INTO dramas(id,title,created_at,updated_at) VALUES(7,?,?,?)').run('原有项目', ts, ts)
    original.prepare('INSERT INTO ai_service_configs(id,name,service_type,base_url,api_key,created_at,updated_at) VALUES(9,?,?,?,?,?,?)').run('原有模型','image','https://example.invalid','synthetic-history-key',ts,ts)
    original.prepare('INSERT INTO sys_task(id,type,drama_id,config_id,status,local_path,created_at,updated_at) VALUES(11,?,?,?,?,?,?,?)').run('image',7,9,'completed','static/images/original.png',ts,ts)
    const files = ['original.png','original.mp4']
    for (const name of files) writeFileSync(path.join(dir,name), Buffer.from(`historical-${name}`))
    const rows = new Map(TENANT_TABLES.map(table => [table,original.prepare(`SELECT * FROM "${table}"`).all()]))
    await original.backup(path.join(dir,'copy.sqlite3'))
    copy = new Database(path.join(dir,'copy.sqlite3'))
    migrateTenants(copy); migrateTenants(copy)
    for (const table of TENANT_TABLES) {
      const migrated = copy.prepare(`SELECT * FROM "${table}"`).all() as any[]
      for (const row of migrated) assert.equal(row.tenant_id,HISTORY_TENANT)
      assert.deepEqual(migrated.map(({tenant_id,...row})=>row),rows.get(table))
    }
    assert.equal(original.prepare('SELECT 1 FROM auth_migrations WHERE version=2').get(),undefined)
    for (const name of files) assert.equal(readFileSync(path.join(dir,name)).toString(),`historical-${name}`)
  } finally { copy?.close(); original.close(); rmSync(dir,{recursive:true,force:true}) }
})
