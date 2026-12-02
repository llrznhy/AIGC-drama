import {test} from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import {migrateAuth} from '../src/db/auth-migrations.js'
import {initSqliteSchema} from '../src/db/sqlite-schema.js'
import {migrateTenants} from '../src/db/tenant-migrations.js'
import {asConnection} from '../src/db/connection.js'
import {initializeDemo} from '../src/services/demo-project.js'
import {Hono} from 'hono'
import {companyRoutes} from '../src/routes/companies.js'
import {createAccount,newSession} from '../src/services/auth.js'
test('示例 HTTP 入口拒绝匿名、普通成员和其他公司管理员',async()=>{
 const sqlite=new Database(':memory:');migrateAuth(sqlite);initSqliteSchema(sqlite);migrateTenants(sqlite);const db=asConnection(sqlite)
 try {
  for(const id of ['company-a','company-b'])await db.run("INSERT INTO tenants(id,name,kind,created_at) VALUES(?,?,'company','test')",[id,id])
  const cookies: Record<string,string>={}
  for(const [name,tenant,role] of [['owner-a','company-a','owner'],['owner-b','company-b','owner'],['member','company-a','member']]){
   const id=await createAccount(db,name+'@example.test','Synthetic-29-password!');await db.run('INSERT INTO tenant_memberships VALUES(?,?,?,?)',[tenant,id,role,'test']);cookies[name]='huobao_session='+await newSession(db,id)
  }
  const app=new Hono().route('/api/v1',companyRoutes(db))
  const send=(tenant:string,cookie?:string)=>app.request('/api/v1/companies/'+tenant+'/demo',{method:'POST',headers:cookie?{Cookie:cookie}:{}})
  assert.equal((await send('company-a')).status,401)
  assert.equal((await send('company-a',cookies.member)).status,403)
  assert.equal((await send('company-b',cookies['owner-a'])).status,403)
  assert.equal((await send('company-a',cookies['owner-a'])).status,200)
  assert.equal((await send('company-b',cookies['owner-b'])).status,200)
  assert.equal((await (await send('company-a',cookies['owner-a'])).json()).data.created,false)
 } finally {await db.close()}
})
test('两公司示例幂等、归属正确、失败回滚且没有生成记录',async()=>{
 const sqlite=new Database(':memory:');migrateAuth(sqlite);initSqliteSchema(sqlite);migrateTenants(sqlite)
 const db=asConnection(sqlite)
 try{
 for(const id of ['demo-a','demo-b'])await db.run("INSERT INTO tenants(id,name,kind,created_at) VALUES(?,?,'company',?)",[id,id,new Date().toISOString()])
 const a=await initializeDemo(db,'demo-a'),b=await initializeDemo(db,'demo-b');assert.notEqual(a.id,b.id)
 assert.deepEqual(await initializeDemo(db,'demo-a'),{id:a.id,created:false})
 assert.equal((await db.get<{n:number}>('SELECT count(*) n FROM storyboards WHERE tenant_id=?',['demo-a']))?.n,3)
 assert.equal((await db.get<{n:number}>('SELECT count(*) n FROM sys_task'))?.n,0)
 await assert.rejects(initializeDemo(db,'unknown'))
 sqlite.exec("CREATE TRIGGER reject_demo BEFORE INSERT ON storyboards BEGIN SELECT RAISE(ABORT,'test failure'); END")
 await db.run("INSERT INTO tenants(id,name,kind,created_at) VALUES('demo-fail','fail','company','test')")
 await assert.rejects(initializeDemo(db,'demo-fail'))
 assert.equal((await db.get<{n:number}>("SELECT count(*) n FROM dramas WHERE tenant_id='demo-fail'"))?.n,0)
 }finally{await db.close()}
})
