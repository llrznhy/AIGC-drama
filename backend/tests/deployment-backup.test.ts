import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Pool } from 'pg'
import { postgresConnection } from '../src/db/connection.js'
import { applicationTables, migratePostgres, seedPostgres, requirePostgresMigration } from '../src/db/postgres-migrations.js'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { createAccount } from '../src/services/auth.js'

test('原生 PostgreSQL 16 pg_dump/pg_restore 保留账号、迁移、配置和主键', {skip:!process.env.POSTGRES_TEST_URL||!process.env.PG_TOOLS_DIR},async()=>{
  const base=new URL(process.env.POSTGRES_TEST_URL!)
  assert.equal(base.hostname,'127.0.0.1');assert.equal(base.pathname,'/postgres')
  const root=mkdtempSync(path.join(tmpdir(),'huobao-pg-backup-')),prefix='huobao_deploy_'+randomBytes(6).toString('hex'),names=[prefix,prefix+'_restore']
  const pool=new Pool({connectionString:base.toString()}),created:string[]=[]
  const suffix=process.platform==='win32'?'.exe':''
  const dump=path.join(process.env.PG_TOOLS_DIR!,'pg_dump'+suffix),restore=path.join(process.env.PG_TOOLS_DIR!,'pg_restore'+suffix),file=path.join(root,'database.dump')
  const env={...process.env,PGHOST:base.hostname,PGPORT:base.port||'5432',PGUSER:decodeURIComponent(base.username),PGPASSWORD:decodeURIComponent(base.password)}
  try{
    assert.match(execFileSync(dump,['--version'],{encoding:'utf8'}),/ 16\./)
    for(const name of names){await pool.query(`CREATE DATABASE "${name}"`);created.push(name)}
    const sourceUrl=new URL(base),targetUrl=new URL(base);sourceUrl.pathname='/'+names[0];targetUrl.pathname='/'+names[1]
    const source=await postgresConnection(sourceUrl.toString()),target=await postgresConnection(targetUrl.toString())
    try{
      await migratePostgres(source);await seedPostgres(source);await createAccount(source,'backup@example.test','synthetic-backup-password','admin')
      const now=new Date().toISOString()
      await source.run("INSERT INTO dramas(id,tenant_id,title,created_at,updated_at) VALUES(42,'history-company','备份测试',?,?)",[now,now])
      await source.run("INSERT INTO ai_service_configs(id,tenant_id,service_type,name,base_url,api_key,created_at,updated_at) VALUES(98,'history-company','text','测试','http://127.0.0.1','synthetic-backup-key',?,?)",[now,now])
      await source.exec('ALTER TABLE dramas ALTER COLUMN id RESTART WITH 43')
      execFileSync(dump,['--format=custom','--no-owner','--no-acl','--file',file],{env:{...env,PGDATABASE:names[0]},stdio:'ignore',windowsHide:true})
      execFileSync(restore,['--single-transaction','--exit-on-error','--no-owner','--no-acl','--dbname',names[1],file],{env,stdio:'ignore',windowsHide:true})
      await requirePostgresMigration(target)
      const tables=[...applicationTables.map(table=>getTableConfig(table).name),'auth_migrations','postgres_migrations','tenant_security']
      for(const table of tables){
        const query=`SELECT row_to_json(t) AS row FROM "${table}" t ORDER BY row_to_json(t)::text`
        const fingerprint=(rows:object[])=>createHash('sha256').update(JSON.stringify(rows)).digest('hex')
        assert.equal(fingerprint(await target.all(query)),fingerprint(await source.all(query)),'备份恢复内容不一致：'+table)
      }
      const added=await target.get<{id:number}>("INSERT INTO dramas(tenant_id,title,created_at,updated_at) VALUES('history-company','恢复后新增',?,?) RETURNING id",[now,now])
      assert.ok(added!.id>42)
    }finally{await source.close();await target.close()}
  }finally{
    for(const name of created)await pool.query(`DROP DATABASE "${name}" WITH (FORCE)`)
    await pool.end()
    if(path.dirname(path.resolve(root))!==path.resolve(tmpdir())||!path.basename(root).startsWith('huobao-pg-backup-'))throw new Error('拒绝清理非测试目录')
    rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
})
