import { test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { Hono } from 'hono'
import { authRoutes, csrf } from '../src/routes/auth.js'
import { migrateAuth } from '../src/db/auth-migrations.js'
import { initSqliteSchema } from '../src/db/sqlite-schema.js'
import { migrateTenants } from '../src/db/tenant-migrations.js'
import { createAccount } from '../src/services/auth.js'
import { publicOrigin } from '../src/services/public-origin.js'

test('HTTPS 代理后的 Secure Cookie、CSRF 与可信客户端限流', async () => {
  const previous={PUBLIC_ORIGIN:process.env.PUBLIC_ORIGIN,NODE_ENV:process.env.NODE_ENV,TRUST_PROXY:process.env.TRUST_PROXY}
  const db=new Database(':memory:')
  try {
    process.env.PUBLIC_ORIGIN='https://demo.example.test';process.env.NODE_ENV='production';process.env.TRUST_PROXY='1'
    migrateAuth(db);initSqliteSchema(db);migrateTenants(db)
    await createAccount(db,'admin@example.test','synthetic-deploy-password','admin')
    const app=new Hono();app.use('*',csrf);app.route('/api/v1/auth',authRoutes(db))
    const request=(path:string,body:unknown,origin='https://demo.example.test',host='demo.example.test',ip='192.0.2.10')=>app.request(`http://${host}/api/v1/auth/${path}`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Huobao-Client-IP':ip,'X-Forwarded-Proto':'http'},body:JSON.stringify(body)})
    const response=await request('login',{email:'admin@example.test',password:'synthetic-deploy-password'})
    assert.equal(response.status,200);assert.match(response.headers.get('set-cookie')!,/; Secure/i);assert.match(response.headers.get('set-cookie')!,/HttpOnly/i)
    assert.equal((await request('login',{},'http://localhost:3013')).status,403)
    assert.equal((await request('login',{},'https://evil.example')).status,403)
    assert.equal((await request('login',{},'https://demo.example.test','evil.example')).status,403)
    assert.equal((await request('logout',{})).status,200)
    for(let i=0;i<20;i++)assert.equal((await request('login',{},undefined,undefined,'192.0.2.20')).status,400)
    assert.equal((await request('login',{},undefined,undefined,'192.0.2.20')).status,429)
    assert.equal((await request('login',{},undefined,undefined,'192.0.2.21')).status,400)
    process.env.PUBLIC_ORIGIN='http://demo.example.test';assert.throws(publicOrigin,/HTTPS/)
    process.env.PUBLIC_ORIGIN='https://demo.example.test/path';assert.throws(publicOrigin,/无路径/)
  } finally {db.close();for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value}}
})
