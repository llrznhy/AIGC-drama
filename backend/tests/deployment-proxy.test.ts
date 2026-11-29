import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import https from 'node:https'
import Database from 'better-sqlite3'
import { migrateAuth } from '../src/db/auth-migrations.js'
import { initSqliteSchema } from '../src/db/sqlite-schema.js'
import { migrateTenants } from '../src/db/tenant-migrations.js'
import { createAccount } from '../src/services/auth.js'

const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
async function freePort(){const server=createServer();await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const port=(server.address() as AddressInfo).port;await new Promise<void>(resolve=>server.close(()=>resolve()));return port}
test('真实 Caddy TLS 代理连接生产命令：登录、SPA、CSRF、媒体 Range 与退出', {skip:!process.env.CADDY_TEST_BIN,timeout:45000}, async()=>{
  const root=mkdtempSync(path.join(tmpdir(),'huobao-tls-')),file=path.join(root,'test.sqlite3'),backendPort=await freePort(),tlsPort=await freePort()
  const db=new Database(file)
  migrateAuth(db);initSqliteSchema(db);migrateTenants(db);await createAccount(db,'tls@example.test','synthetic-tls-password','admin');db.close()
  mkdirSync(path.join(root,'static'));mkdirSync(path.join(root,'workspace'))
  writeFileSync(path.join(root,'static','video.mp4'),Buffer.from('000000186674797069736f6d0000000069736f6d6d703432','hex'))
  const origin=`https://localhost:${tlsPort}`,storage=path.join(root,'caddy').replaceAll('\\','/')
  const config=`{
    admin off
    auto_https disable_redirects
    skip_install_trust
    storage file_system {
      root "${storage}"
    }
  }
  ${origin} {
    bind 127.0.0.1
    tls internal
    reverse_proxy 127.0.0.1:${backendPort} {
      header_up X-Huobao-Client-IP {remote_host}
      flush_interval -1
    }
  }`
  const configFile=path.join(root,'Caddyfile');writeFileSync(configFile,config)
  const child=spawn(process.execPath,['--import','tsx','src/index.ts'],{env:{...process.env,DB_DRIVER:'sqlite',SQLITE_PATH:file,NODE_ENV:'production',PUBLIC_ORIGIN:origin,TRUST_PROXY:'1',HOST:'127.0.0.1',PORT:String(backendPort),DOTENV_CONFIG_PATH:path.join(root,'no-env'),HUOBAO_DATA_DIR:root,STORAGE_PATH:path.join(root,'static'),WORKSPACE_PATH:path.join(root,'workspace'),FRONTEND_DIST:path.resolve('../frontend/.output/public'),HUOBAO_SKIP_TASK_RECOVERY:'1'},stdio:'ignore',windowsHide:true})
  const caddy=spawn(process.env.CADDY_TEST_BIN!,['run','--config',configFile,'--adapter','caddyfile'],{stdio:'ignore',windowsHide:true})
  const certificate=path.join(root,'caddy','pki','authorities','local','root.crt')
  const request=(url:string,method='GET',body?:unknown,cookie?:string,extra:Record<string,string>={})=>new Promise<{status:number;headers:import('node:http').IncomingHttpHeaders;body:Buffer}>((resolve,reject)=>{
    const req=https.request({hostname:'127.0.0.1',servername:'localhost',port:tlsPort,path:url,method,ca:readFileSync(certificate),headers:{Host:`localhost:${tlsPort}`,Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...extra}},res=>{
      const chunks:Buffer[]=[];res.on('data',chunk=>chunks.push(Buffer.from(chunk)));res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,body:Buffer.concat(chunks)}))
    });req.on('error',reject);req.setTimeout(3000,()=>req.destroy(new Error('本机TLS请求超时')));req.end(body===undefined?undefined:JSON.stringify(body))
  })
  try{
    let ready=false
    for(let i=0;i<150;i++){try{if(existsSync(certificate))ready=(await request('/api/v1/health')).status===200}catch{/* 等待两个独立本机服务 */}if(ready)break;await delay(100)}
    assert.ok(ready,'本机 TLS 代理未就绪')
    assert.equal((await request('/api/v1/dramas')).status,401)
    const response=await request('/api/v1/auth/login','POST',{email:'tls@example.test',password:'synthetic-tls-password'})
    assert.equal(response.status,200);const setCookie=response.headers['set-cookie']![0];assert.match(setCookie,/Secure/);assert.match(setCookie,/HttpOnly/)
    const cookie=setCookie.split(';')[0]
    assert.equal((await request('/api/v1/dramas','GET',undefined,cookie)).status,200)
    assert.equal((await request('/drama/1')).status,200)
    assert.equal((await request('/api/v1/no-such-api','GET',undefined,cookie)).status,404)
    assert.equal((await request('/api/v1/dramas','POST',{},cookie,{Origin:'https://evil.example'})).status,403)
    const media=await request('/static/video.mp4','GET',undefined,cookie,{Range:'bytes=0-3'})
    assert.equal(media.status,206);assert.equal(media.body.length,4);assert.match(String(media.headers['content-range']),/^bytes 0-3\//)
    assert.equal((await request('/static/video.mp4')).status,401)
    assert.equal((await request('/api/v1/auth/logout','POST',{},cookie)).status,200)
    assert.equal((await request('/api/v1/dramas','GET',undefined,cookie)).status,401)
    // Caddy 覆盖客户端伪造的 IP；不能靠改请求头绕过同一来源的登录限流。
    let lastStatus=0
    for(let i=1;i<=21;i++)lastStatus=(await request('/api/v1/auth/login','POST',{},undefined,{'X-Huobao-Client-IP':`192.0.2.${i}`})).status
    assert.equal(lastStatus,429)
  } finally {
    for(const process of [child,caddy]){if(process.exitCode===null){process.kill();await Promise.race([new Promise(resolve=>process.once('exit',resolve)),delay(4000)])}}
    if(path.dirname(path.resolve(root))!==path.resolve(tmpdir())||!path.basename(root).startsWith('huobao-tls-'))throw new Error('拒绝清理非测试目录')
    rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
})
