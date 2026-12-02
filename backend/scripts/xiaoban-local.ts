import assert from 'node:assert/strict'
// 专用本地业务验收。绝不加载真实 dotenv 或已有数据库。
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import {randomBytes} from 'node:crypto'
import {syncBuiltinESMExports} from 'node:module'
import Database from 'better-sqlite3'
import {migrateAuth} from '../src/db/auth-migrations.js'
import {migrateTenants} from '../src/db/tenant-migrations.js'
import {initSqliteSchema} from '../src/db/sqlite-schema.js'
import {createAccount} from '../src/services/auth.js'
import {asConnection} from '../src/db/connection.js'

const [command, supplied]=process.argv.slice(2)
const allowed=path.resolve('../tmp'),root=path.resolve(supplied||'')
if(!supplied||!root.startsWith(allowed+path.sep)||!path.basename(root).startsWith('xiaoban-business-'))throw Error('仅允许 tmp/xiaoban-business-* 专用目录')
if(fs.existsSync(root)&&!fs.realpathSync(root).startsWith(fs.realpathSync(allowed)+path.sep))throw Error('拒绝指向测试目录外的符号链接')
const file=path.join(root,'test.sqlite3'),manifest=path.join(root,'environment.json'),secrets=path.join(root,'credentials.json')
type Environment={port:number}
type Account={email:string,password:string}
if(command==='prepare'){
 if(fs.existsSync(root))throw Error('拒绝覆盖已存在目录')
 fs.mkdirSync(root,{recursive:true,mode:0o700});fs.mkdirSync(path.join(root,'static'));fs.mkdirSync(path.join(root,'workspace'))
 const listener=net.createServer();await new Promise<void>(r=>listener.listen(0,'127.0.0.1',r));const port=(listener.address() as net.AddressInfo).port;await new Promise<void>(r=>listener.close(()=>r()))
 const sqlite=new Database(file);migrateAuth(sqlite);initSqliteSchema(sqlite);migrateTenants(sqlite);const db=asConnection(sqlite)
 const accounts:Record<string,Account>={}
 try{
  for(const id of ['acceptance-a','acceptance-b'])await db.run("INSERT INTO tenants(id,name,kind,created_at) VALUES(?,?,'company',?)",[id,id==='acceptance-a'?'验收公司 A':'验收公司 B',new Date().toISOString()])
  for(const [name,tenant,role,platform] of [['platform','','','admin'],['a-admin','acceptance-a','owner','user'],['a-member','acceptance-a','member','user'],['b-member','acceptance-b','member','user']]){
   const email=name+'@xiaoban.test',password=randomBytes(24).toString('base64url')+'Aa1!';const id=await createAccount(db,email,password,platform as 'admin'|'user');accounts[name]={email,password}
   if(tenant)await db.run('INSERT INTO tenant_memberships VALUES(?,?,?,?)',[tenant,id,role,new Date().toISOString()])
  }
 }finally{await db.close()}
 fs.writeFileSync(secrets,JSON.stringify(accounts,null,2),{mode:0o600});fs.writeFileSync(manifest,JSON.stringify({port}));console.log('独立验收目录已准备；临时密码仅存 credentials.json，未输出。')
}else if(command==='serve'){
 const {port}=JSON.parse(fs.readFileSync(manifest,'utf8')) as Environment
 fs.writeFileSync(path.join(root,'server.pid'),String(process.pid))
 // 即使界面误点生成，也不能访问厂商；不允许任何外部 Socket/fetch。
 const connect=net.Socket.prototype.connect
 net.Socket.prototype.connect=function(this: net.Socket, ...args: Parameters<typeof connect>){let options:unknown=args[0];if(Array.isArray(options))options=options[0];const o=options&&typeof options==='object'?options as {host?:string;port?:number}:undefined;const host=o?.host||(typeof args[1]==='string'?args[1]:'localhost');if(!['localhost','127.0.0.1','::1'].includes(host)||Number(o?.port??options)!==port)throw Error('验收禁止模型和外部连接');return Reflect.apply(connect,this,args)} as typeof connect
 syncBuiltinESMExports();globalThis.fetch=async()=>{throw Error('验收禁止模型调用')}
 Object.assign(process.env,{DB_DRIVER:'sqlite',SQLITE_PATH:file,HUOBAO_DATA_DIR:root,STORAGE_PATH:path.join(root,'static'),WORKSPACE_PATH:path.join(root,'workspace'),FRONTEND_DIST:path.resolve('../frontend/.output/public'),DOTENV_CONFIG_PATH:path.join(root,'no-env'),HUOBAO_SKIP_TASK_RECOVERY:'1',HOST:'127.0.0.1',PORT:String(port),PUBLIC_ORIGIN:'',PUBLIC_BASE_URL:`http://127.0.0.1:${port}`,TRUST_PROXY:'0'})
 await import('../src/index.js')
 console.log(`晓伴真实隔离业务：http://127.0.0.1:${port}/login（禁止外部模型连接）`)
}else if(command==='verify'){
 const {port}=JSON.parse(fs.readFileSync(manifest,'utf8')) as Environment,base=`http://127.0.0.1:${port}`
 const accounts=JSON.parse(fs.readFileSync(secrets,'utf8')) as Record<string,Account>
 const request=(route:string,method='GET',body?:unknown,cookie?:string)=>fetch(base+'/api/v1'+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)})
 async function data(route:string,method:string,body:unknown,cookie:string){const response=await request(route,method,body,cookie);assert.ok(response.ok,method+' '+route+' status '+response.status);return (await response.json()).data}
 const cookies:Record<string,string>={}
 for(const [name,account]of Object.entries(accounts)){const response=await request('/auth/login','POST',account);assert.equal(response.status,200);cookies[name]=response.headers.get('set-cookie')!.split(';')[0];assert.equal((await request('/auth/me','GET',undefined,cookies[name])).status,200)}
 assert.equal((await request('/auth/register','POST',{email:'weak@xiaoban.test',password:'123456789012'})).status,400)
 const results=await Promise.all(Array.from({length:8},()=>data('/companies/acceptance-a/demo','POST',{},cookies['a-admin'])))
 const id=results[0].id;assert.ok(results.every(r=>r.id===id));assert.equal((await request('/companies/acceptance-a/demo','POST',{},cookies['a-member'])).status,403)
 assert.equal((await request('/companies/acceptance-a/demo','POST',{},cookies['b-member'])).status,403)
 const list=await data('/dramas','GET',undefined,cookies['a-member']);assert.equal(list.items.length,1)
 const detail=await data('/dramas/'+id,'GET',undefined,cookies['a-member']);assert.equal(detail.episodes.length,1);assert.equal(detail.characters.length,2);assert.equal(detail.scenes.length,1)
 const previous=path.join(root,'http-report.json')
 if(fs.existsSync(previous)){assert.equal(JSON.parse(fs.readFileSync(previous,'utf8')).templateId,id);assert.equal(detail.description,'验收编辑保留')}
 const episode=detail.episodes[0].id
 const boards=await data('/episodes/'+episode+'/storyboards','GET',undefined,cookies['a-member']);assert.equal((Array.isArray(boards)?boards:boards.items).length,3)
 await data('/dramas/'+id,'PUT',{description:'验收编辑保留'},cookies['a-member']);assert.equal((await data('/dramas/'+id,'GET',undefined,cookies['a-member'])).description,'验收编辑保留')
 assert.equal((await data('/dramas','GET',undefined,cookies['b-member'])).items.length,0)
 assert.equal((await request('/dramas/'+id,'GET',undefined,cookies['b-member'])).status,404)
 assert.equal((await request('/episodes','POST',{drama_id:id,title:'bad'},cookies['b-member'])).status,404)
 const sqlite=new Database(file,{readonly:true});try{assert.equal((sqlite.prepare('SELECT count(*) n FROM sys_task').get() as {n:number}).n,0);assert.equal((sqlite.prepare('SELECT count(*) n FROM storyboards WHERE video_url IS NOT NULL OR composed_image IS NOT NULL').get() as {n:number}).n,0)}finally{sqlite.close()}
 for(const cookie of Object.values(cookies)){await data('/auth/logout','POST',{},cookie);assert.equal((await request('/auth/me','GET',undefined,cookie)).status,401)}
 fs.writeFileSync(path.join(root,'http-report.json'),JSON.stringify({loginLogout:true,passwordPolicy:true,concurrentInitialization:8,templateId:id,shape:[1,2,1,3],memberEdit:true,crossCompanyDenied:true,noGenerationRecords:true},null,2));console.log('真实隔离 HTTP 业务验收通过（未输出凭据）')
}else throw Error('用法 prepare|serve|verify <tmp/xiaoban-business-唯一目录>')
