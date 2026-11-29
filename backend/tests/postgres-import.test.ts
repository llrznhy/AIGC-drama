import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { postgresConnection } from '../src/db/connection.js'
import { migratePostgres, requirePostgresMigration, seedPostgres } from '../src/db/postgres-migrations.js'
import { importSqlite } from '../src/db/postgres-import.js'
import { migrateAuth } from '../src/db/auth-migrations.js'
import { initSqliteSchema } from '../src/db/sqlite-schema.js'
import { migrateTenants } from '../src/db/tenant-migrations.js'
import { createAccount, newSession, sessionUser, verifyPassword } from '../src/services/auth.js'

test('PostgreSQL 显式迁移、只读导入、完整校验、序列与失败回滚', { skip: !process.env.POSTGRES_IMPORT_TEST_URL, timeout:60000 }, async () => {
  const url = new URL(process.env.POSTGRES_IMPORT_TEST_URL!)
  assert.equal(url.hostname,'127.0.0.1'); assert.match(url.pathname,/^\/huobao_test_/)
  const dir = mkdtempSync(path.join(tmpdir(),'huobao-import-')), file = path.join(dir,'source.sqlite3')
  const source = new Database(file), target = await postgresConnection(url.toString())
  try {
    await assert.rejects(requirePostgresMigration(target),/尚未迁移/)
    migrateAuth(source); initSqliteSchema(source)
    const id = await createAccount(source,'history@example.test','synthetic-test-password','admin')
    const ts = new Date().toISOString()
    source.prepare('INSERT INTO dramas(id,title,created_at,updated_at) VALUES(42,?,?,?)').run('历史项目',ts,ts)
    migrateTenants(source)
    source.prepare("INSERT INTO ai_service_configs(id,tenant_id,service_type,provider,name,base_url,api_key,model,created_at,updated_at) VALUES(98,'history-company','image','openai','历史配置','https://models.example.invalid','synthetic-import-key','[]',?,?)").run(ts,ts)
    source.close()
    const checksum = () => createHash('sha256').update(readFileSync(file)).digest('hex'), before = checksum()
    await migratePostgres(target); await migratePostgres(target)
    const report = await importSqlite(file,target)
    assert.ok(report.every(t=>t.primaryKeysMatch && t.contentsMatch && t.source===t.target))
    assert.equal(report.find(t=>t.table==='dramas')?.companies[0].source,1)
    assert.equal(checksum(),before)
    await importSqlite(file,target,true)
    const user = await target.get<{password_hash:string}>('SELECT password_hash FROM users WHERE id=?',[id])
    assert.ok(await verifyPassword('synthetic-test-password',user!.password_hash))
    const token = await newSession(target,id)
    assert.equal((await sessionUser(target,token))?.tenant_id,'history-company')
    await assert.rejects(importSqlite(file,target),/非空/)
    assert.equal((await target.get<{n:number}>('SELECT COUNT(*) AS n FROM dramas'))?.n,1)
    const added = await target.get<{id:number}>("INSERT INTO dramas(tenant_id,title,created_at,updated_at) VALUES('history-company','新增',?,?) RETURNING id",[ts,ts])
    assert.ok(added!.id>42)
    // 在第二个新空目标中强制制造源库历史孤儿；失败必须回滚所有业务和安全数据。
    const bad = new Database(file)
    try { bad.exec('DROP TRIGGER guard_episodes_INSERT')
    bad.prepare("INSERT INTO episodes(id,drama_id,episode_number,title,created_at,updated_at,tenant_id) VALUES(77,999999,1,'孤儿',?,?,'history-company')").run(ts,ts)
    } finally { bad.close() }
    const rollbackUrl = new URL(url); rollbackUrl.pathname += '_rollback'
    const rollback = await postgresConnection(rollbackUrl.toString())
    try {
      await migratePostgres(rollback)
      await assert.rejects(importSqlite(file,rollback))
      for(const name of ['users','tenants','dramas','episodes','tenant_security']) assert.equal((await rollback.get<{n:number}>(`SELECT COUNT(*) AS n FROM ${name}`))?.n,0)
      await rollback.exec('CREATE TABLE unrelated_data(id integer)')
      await assert.rejects(importSqlite(file,rollback),/其他应用表/)
      await rollback.exec('DROP TABLE unrelated_data')
      await seedPostgres(rollback)
      const adminId = await createAccount(rollback,'fresh-admin@example.test','synthetic-admin-password','admin')
      const adminSession = await newSession(rollback,adminId)
      assert.equal((await sessionUser(rollback,adminSession))?.platform_role,'admin')
      assert.ok((await rollback.get<{n:number}>('SELECT COUNT(*) AS n FROM style_presets'))!.n>0)
    } finally { await rollback.close() }
  } finally { if(source.open)source.close(); await target.close(); rmSync(dir,{recursive:true,force:true}) }
})
