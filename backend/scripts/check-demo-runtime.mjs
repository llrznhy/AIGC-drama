// 仅供 docker-demo-acceptance 在全新测试库中以内联模块执行。
import assert from 'node:assert/strict'
import {database as db} from './src/db/index.ts'
import {initializeDemo} from './src/services/demo-project.ts'
assert.equal(process.env.DEMO_RUNTIME_TEST,'1')
assert.equal(db.driver,'postgres')
const ids=['synthetic-pg-demo-a','synthetic-pg-demo-b','synthetic-pg-demo-fail']
try{
 for(const id of ids){assert.equal(await db.get('SELECT id FROM tenants WHERE id=?',[id]),undefined);await db.run("INSERT INTO tenants(id,name,kind,created_at) VALUES(?,?,'company','test')",[id,id])}
 const results=await Promise.all(Array.from({length:6},()=>initializeDemo(db,ids[0])))
 assert.ok(results.every(r=>r.id===results[0].id));assert.equal(results.filter(r=>r.created).length,1)
 const b=await initializeDemo(db,ids[1]);assert.notEqual(b.id,results[0].id)
 for(const tenant of ids.slice(0,2)){assert.equal((await db.get('SELECT count(*) n FROM storyboards WHERE tenant_id=?',[tenant])).n,3);assert.equal((await db.get('SELECT count(*) n FROM characters WHERE tenant_id=?',[tenant])).n,2)}
 const failing={...db,transaction:work=>db.transaction(tx=>work({...tx,get:(sql,params)=>{if(sql.startsWith('INSERT INTO storyboards '))throw Error('synthetic failure');return tx.get(sql,params)}}))}
 await assert.rejects(initializeDemo(failing,ids[2]))
 assert.equal((await db.get('SELECT count(*) n FROM dramas WHERE tenant_id=?',[ids[2]])).n,0)
 assert.equal((await db.get('SELECT count(*) n FROM sys_task')).n,0)
 console.log('PostgreSQL 模板并发幂等、两公司归属、失败回滚通过')
}finally{await db.close()}
