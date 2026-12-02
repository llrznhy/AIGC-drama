import {test} from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import {Hono} from 'hono'
import {authRoutes,csrf} from '../src/routes/auth.js'
import {migrateAuth} from '../src/db/auth-migrations.js'
import {createAccount} from '../src/services/auth.js'
test('8 位注册登录、接口拒绝绕过、UTF-8 边界及旧账号兼容',async()=>{
 const db=new Database(':memory:');migrateAuth(db)
 const app=new Hono();app.use('*',csrf);app.route('/auth',authRoutes(db))
 const send=(route:string,body:object)=>app.request('http://localhost/auth/'+route,{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify(body)})
 try{
  assert.equal((await send('register',{email:'seven@example.test',password:'Aa1!abc'})).status,400)
  assert.equal((await send('register',{email:'categories@example.test',password:'abcdefgh'})).status,400)
  const eight={email:'eight@example.test',password:'Aa1!abcd'}
  assert.equal((await send('register',eight)).status,201);assert.equal((await send('login',eight)).status,200)
  const unicode={email:'unicode@example.test',password:'界'.repeat(84)+'Aa1!'}
  assert.equal(Buffer.byteLength(unicode.password),256)
  assert.equal((await send('register',unicode)).status,201);assert.equal((await send('login',unicode)).status,200)
  const over=await send('register',{email:'over@example.test',password:unicode.password+'x'})
  assert.equal(over.status,400);assert.equal((await over.json()).message,'密码过长，请缩短后重试')
  const loginOver=await send('login',{...unicode,password:unicode.password+'x'})
  assert.equal(loginOver.status,400);assert.equal((await loginOver.json()).message,'密码过长，请缩短后重试')
  assert.equal((await send('login',{...unicode,password:unicode.password.slice(1)})).status,401)
  await createAccount(db,'legacy@example.test','legacy-test-password')
  assert.equal((await send('login',{email:'legacy@example.test',password:'legacy-test-password'})).status,200)
 }finally{db.close()}
})
