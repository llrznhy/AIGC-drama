// 只读原备份；升级、导入和校验仅在 tmp 及专用本机 PostgreSQL 测试库进行。
import Database from 'better-sqlite3'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { Pool } from 'pg'
import { migrateTenants, TENANT_TABLES } from '../src/db/tenant-migrations.js'
import { applicationTables, migratePostgres } from '../src/db/postgres-migrations.js'
import { importSqlite } from '../src/db/postgres-import.js'
import { postgresConnection, type SqlRow } from '../src/db/connection.js'

const hash = (value: string|Buffer) => createHash('sha256').update(value).digest('hex')
function manifest(root: string): string {
  const entries: string[]=[]
  const visit=(folder:string)=>{for(const item of readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    const file=path.join(folder,item.name)
    if(item.isSymbolicLink())throw new Error('备份中包含链接，拒绝越界复制')
    if(item.isDirectory())visit(file);else entries.push(path.relative(root,file)+':'+hash(readFileSync(file)))
  }}
  visit(root);return hash(entries.join('\n'))
}
function taskFingerprint(rows: SqlRow[]) {return hash(JSON.stringify(rows))}
async function main(){
  const [backupArg,rootArg]=process.argv.slice(2)
  if(!backupArg||!rootArg)throw new Error('必须显式指定原备份目录和独立测试目录')
  const backup=realpathSync(backupArg),root=realpathSync(rootArg)
  if(!backup.startsWith(realpathSync('../backups')+path.sep)||!root.startsWith(realpathSync('../tmp')+path.sep))throw new Error('拒绝访问非备份源或非临时目标')
  const url=new URL(process.env.POSTGRES_URL || 'http://invalid')
  if(url.hostname!=='127.0.0.1'||!/^\/huobao_history_[a-z0-9_]+$/.test(url.pathname))throw new Error('只允许显式的本机历史验收专用库')
  const file=path.join(backup,'huobao.sqlite3'),copy=path.join(root,'source-copy.sqlite3')
  if(existsSync(copy)||existsSync(path.join(root,'static')))throw new Error('目标副本已存在，拒绝覆盖')
  const before=hash(readFileSync(file)),mediaBefore=manifest(path.join(backup,'static'))
  const source=new Database(file,{readonly:true,fileMustExist:true})
  let versions:number[]=[]
  try{
    versions=(source.prepare('SELECT version FROM auth_migrations ORDER BY version').all() as {version:number}[]).map(row=>row.version)
    if(!versions.includes(1)||versions.some(version=>version>2))throw new Error('不支持的源备份迁移版本')
    assert.equal(source.pragma('integrity_check',{simple:true}),'ok')
    await source.backup(copy)
  }finally{source.close()}
  cpSync(path.join(backup,'static'),path.join(root,'static'),{recursive:true,errorOnExist:true,force:false})
  if(existsSync(path.join(backup,'workspace')))cpSync(path.join(backup,'workspace'),path.join(root,'workspace'),{recursive:true,errorOnExist:true,force:false})
  else mkdirSync(path.join(root,'workspace'))
  const sqlite=new Database(copy),snapshots=new Map<string,string>()
  try{
    for(const table of TENANT_TABLES)snapshots.set(table,hash(JSON.stringify(sqlite.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all())))
    if(!versions.includes(2))migrateTenants(sqlite)
    for(const table of TENANT_TABLES){
      const rows=sqlite.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all() as SqlRow[]
      if(!versions.includes(2))for(const row of rows)delete row.tenant_id
      assert.equal(hash(JSON.stringify(rows)),snapshots.get(table),'测试副本增量迁移不得改变原业务值')
    }
    assert.equal(sqlite.pragma('integrity_check',{simple:true}),'ok')
  }finally{sqlite.close()}
  // CREATE DATABASE 仅用于本机专用新测试库，数据库名通过白名单验证。
  const adminUrl=new URL(url);adminUrl.pathname='/postgres'
  const pool=new Pool({connectionString:adminUrl.toString()})
  try{await pool.query(`CREATE DATABASE "${url.pathname.slice(1)}"`)}finally{await pool.end()}
  const target=await postgresConnection(url.toString())
  try{
    await migratePostgres(target)
    const report=await importSqlite(copy,target)
    await importSqlite(copy,target,true)
    const media=new Set<string>()
    const visit=(value:unknown):void=>{
      if(Array.isArray(value)){for(const item of value)visit(item);return}
      if(typeof value!=='string')return
      let raw=value.replace(/^\//,'')
      if(/^https?:\/\//.test(raw)){try{raw=new URL(raw).pathname.replace(/^\//,'')}catch{return}}
      if(raw.startsWith('static/')&&!raw.includes('..')&&!raw.includes('\\'))media.add(raw.split('?')[0])
      if(/^[\[{]/.test(value.trim())){try{visit(JSON.parse(value))}catch{/* 普通文本 */}}
      if(value.startsWith('{')){try{const record=JSON.parse(value) as Record<string,unknown>;for(const item of Object.values(record))visit(item)}catch{/* 普通文本 */}}
    }
    for(const table of applicationTables){
      const config=getTableConfig(table)
      const fields=config.columns.filter(c=>/url|path|image|params|scenes/.test(c.name)).map(c=>c.name)
      if(!fields.length)continue
      for(const row of await target.all(`SELECT ${fields.map(c=>'"'+c+'"').join(',')} FROM "${config.name}"`))for(const value of Object.values(row))visit(value)
    }
    const present=[...media].filter(file=>existsSync(path.join(root,file))).length
    const permissions=await target.all('SELECT platform_role,status,COUNT(*) AS count FROM users GROUP BY platform_role,status ORDER BY platform_role,status')
    const memberships=await target.all('SELECT t.kind,m.role,COUNT(*) AS count FROM tenant_memberships m JOIN tenants t ON m.tenant_id=t.id GROUP BY t.kind,m.role ORDER BY t.kind,m.role')
    const models=await target.all('SELECT tenant_id,service_type,is_active,COUNT(*) AS count FROM ai_service_configs GROUP BY tenant_id,service_type,is_active ORDER BY tenant_id,service_type,is_active')
    const tasks=await target.all('SELECT * FROM sys_task ORDER BY id')
    const result={sourceBackup:path.basename(backup),sourceVersions:versions,copyVersions:[1,2],report,permissions,memberships,models,media:{referenced:media.size,present,missing:media.size-present,copyBytesMatch:mediaBefore===manifest(path.join(root,'static'))},originalBackupUnchanged:before===hash(readFileSync(file)),originalMediaUnchanged:mediaBefore===manifest(path.join(backup,'static')),taskFingerprint:taskFingerprint(tasks)}
    assert.ok(result.originalBackupUnchanged&&result.originalMediaUnchanged&&result.media.copyBytesMatch)
    writeFileSync(path.join(root,'report.json'),JSON.stringify(result,null,2))
    console.log(JSON.stringify({...result,taskFingerprint:undefined},null,2))
  }finally{await target.close()}
}
main().catch(error=>{console.error('历史验收准备失败；未输出数据内容。错误类别：'+(error&&typeof error==='object'&&'code'in error?String(error.code):'校验失败'));process.exitCode=1})
