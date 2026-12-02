// 显式本机 Docker 验收：新项目、新端口、新卷，只使用合成数据，结束只清理自己的项目。
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { checkBrowser } from './docker-demo-browser.mjs'

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
const context=process.env.DOCKER_TEST_CONTEXT || 'desktop-linux'
const image=process.env.DOCKER_TEST_IMAGE
if(!image || !/^[a-z0-9/_.:-]+$/i.test(image))throw Error('请显式指定已构建的 DOCKER_TEST_IMAGE')
const suffix=randomBytes(6).toString('hex'),project='huobao-docker-test-'+suffix,restored='huobao-restore-docker-'+suffix
const root=path.join(repo,'tmp','docker-stack-'+suffix);fs.mkdirSync(root,{recursive:true})
const composeFile=path.join(root,'compose.json'),report={},log=path.join(root,'docker.log')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function docker(args,input){try{return execFileSync('docker',['--context',context,...args],{cwd:repo,encoding:'utf8',input,stdio:['pipe','pipe','pipe'],maxBuffer:20*1024*1024})}catch(error){fs.appendFileSync(log,String(error.stderr || error.message));throw Error('Docker验收命令失败（详情在私有测试日志）：'+args.slice(0,3).join(' '))}}
const dc=(name,args,input)=>docker(['compose','-f',composeFile,'-p',name,...args],input)
function binary(name,args,file,direction){const fd=fs.openSync(file,direction==='output'?'w':'r',0o600);try{execFileSync('docker',['--context',context,'compose','-f',composeFile,'-p',name,...args],{cwd:repo,stdio:direction==='output'?['ignore',fd,'pipe']:[fd,'ignore','pipe'],maxBuffer:10*1024*1024})}finally{fs.closeSync(fd)}}
async function port(){
  // 避开 Windows / Hyper-V 动态高位保留段，只选择已成功试绑定的本机端口。
  for(let attempt=0;attempt<200;attempt++){
    const chosen=20000+randomBytes(2).readUInt16BE()%10000,server=net.createServer()
    const available=await new Promise(resolve=>{server.once('error',()=>resolve(false));server.listen(chosen,'127.0.0.1',()=>resolve(true))})
    if(available){await new Promise(resolve=>server.close(resolve));return chosen}
  }
  throw Error('找不到空闲的本机测试端口')
}
const baseline=docker(['ps','-a','--format','{{.ID}}']).trim().split('\n').filter(Boolean)
fs.writeFileSync(path.join(root,'baseline.json'),JSON.stringify(baseline))
let touched=false
function safeProject(name){assert.ok(name===project||name===restored);assert.ok(!docker(['ps','-aq','--filter','label=com.docker.compose.project='+name]).trim());assert.ok(!docker(['volume','ls','-q','--filter','label=com.docker.compose.project='+name]).trim())}
let ca,origin,tlsPort,httpPort
function request(route,method='GET',body,cookie,headers={}){return new Promise((resolve,reject)=>{
  const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body))
  const req=https.request({hostname:'127.0.0.1',servername:'localhost',port:tlsPort,path:route,method,ca,headers:{Host:`localhost:${tlsPort}`,Origin:origin,'Content-Type':'application/json',...(bytes?{'Content-Length':bytes.length}:{}),...(cookie?{Cookie:cookie}:{}),...headers}},res=>{const parts=[];res.on('data',part=>parts.push(Buffer.from(part)));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(parts)}))});req.setTimeout(15000,()=>req.destroy(Error('HTTPS验收请求超时')));req.on('error',reject);req.end(bytes)
})}
async function api(route,method='GET',body,cookie,expected=200){const response=await request('/api/v1'+route,method,body,cookie);assert.equal(response.status,expected,method+' '+route);return JSON.parse(response.bytes.toString()).data}
async function login(email,password){const response=await request('/api/v1/auth/login','POST',{email,password});assert.equal(response.status,200,'登录失败');const value=response.headers['set-cookie']?.[0]||'';assert.ok(value.includes('Secure')&&value.includes('HttpOnly'),'Cookie安全属性缺失');return value.split(';')[0]}
async function ready(){for(let i=0;i<90;i++){try{if((await request('/api/v1/health')).status===200)return}catch{}await delay(1000)}throw Error('代理健康检查超时')}
async function upload(kind,bytes,mime,cookie){const boundary='huobao-'+randomBytes(10).toString('hex'),name=kind==='video'?'fixture.mp4':'fixture.png';const body=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`),bytes,Buffer.from(`\r\n--${boundary}--\r\n`)]);const response=await request('/api/v1/upload/'+kind,'POST',body,cookie,{'Content-Type':'multipart/form-data; boundary='+boundary});assert.equal(response.status,200,'上传失败：'+kind);return JSON.parse(response.bytes.toString()).data}
try{
  assert.equal(JSON.parse(docker(['version','--format','{{json .Server}}'])).Os,'linux')
  safeProject(project);safeProject(restored)
  assert.equal(docker(['image','inspect','--format','{{.Os}}/{{.Architecture}}',image]).trim(),'linux/amd64')
  tlsPort=await port();do{httpPort=await port()}while(httpPort===tlsPort);origin=`https://localhost:${tlsPort}`
  const config=JSON.parse(docker(['compose','--env-file','deploy/demo.env.example','-f','docker-compose.yml','config','--format','json']))
  config.name=project
  for(const entries of [config.volumes,config.networks,config.secrets])for(const item of Object.values(entries||{}))delete item.name
  config.services.app.image=image;delete config.services.app.build
  config.services.app.environment.PUBLIC_ORIGIN=origin;config.services.app.environment.PUBLIC_BASE_URL=origin
  config.services.app.environment.HUOBAO_SKIP_TASK_RECOVERY='1'
  const guard=path.join(root,'network-guard.cjs')
  fs.writeFileSync(guard,`const net=require('node:net');const original=net.Socket.prototype.connect;net.Socket.prototype.connect=function(...args){let o=args[0];if(Array.isArray(o))o=o[0];const host=o&&typeof o==='object'?o.host:(typeof args[1]==='string'?args[1]:'localhost'),port=Number(o&&typeof o==='object'?o.port:o);if(!((host==='db'&&port===5432)||(['localhost','127.0.0.1','::1'].includes(host)&&port===5679)))throw Error('Docker验收禁止外部连接');return Reflect.apply(original,this,args)};const fetch=globalThis.fetch;globalThis.fetch=(input,init)=>{const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(!['localhost','127.0.0.1'].includes(u.hostname)||u.port!=='5679')return Promise.reject(Error('Docker验收禁止模型请求'));return fetch(input,init)};require('node:module').syncBuiltinESMExports();`)
  config.services.app.environment.NODE_OPTIONS='--require=/validation-network-guard.cjs'
  config.services.app.volumes.push({type:'bind',source:guard,target:'/validation-network-guard.cjs',read_only:true})
  const passwordFile=path.join(root,'postgres_password');fs.writeFileSync(passwordFile,randomBytes(32).toString('hex'),{mode:0o600});config.secrets.postgres_password.file=passwordFile
  const caddyFile=path.join(root,'Caddyfile')
  fs.writeFileSync(caddyFile,`{\n admin off\n auto_https disable_redirects\n skip_install_trust\n}\nhttps://localhost {\n tls internal\n reverse_proxy app:5679 {\n header_up X-Huobao-Client-IP {remote_host}\n flush_interval -1\n }\n}\nhttp://localhost {\n redir ${origin}{uri} permanent\n}\n`)
  config.services.proxy.volumes=config.services.proxy.volumes.map(volume=>volume.target==='/etc/caddy/Caddyfile'?{...volume,source:caddyFile}:volume)
  config.services.proxy.ports=[{target:443,published:String(tlsPort),host_ip:'127.0.0.1',protocol:'tcp'},{target:80,published:String(httpPort),host_ip:'127.0.0.1',protocol:'tcp'}]
  for(const service of Object.values(config.services))service.restart='no'
  fs.writeFileSync(composeFile,JSON.stringify(config,null,2))
  console.log('测试项目：'+project+'；端口仅本机：'+httpPort+'/'+tlsPort)
  touched=true
  dc(project,['up','-d','--wait','--wait-timeout','120','db'])
  for(const command of ['migrate','init-empty'])dc(project,['run','-T','--rm','--no-deps','app','node','--import','tsx','scripts/pg-db.ts',command])
  if(process.env.DOCKER_TEST_DEMO==='1'){
    const check=fs.readFileSync(path.join(repo,'backend/scripts/check-demo-runtime.mjs'),'utf8')
    dc(project,['run','-T','--rm','--no-deps','-e','DEMO_RUNTIME_TEST=1','app','node','--import','tsx','--input-type=module','-e',check])
    report.postgresDemoConcurrencyAndRollback=true
  }
  const password=randomBytes(24).toString('hex')+'Aa1!',adminEmail='platform@example.test'
  const adminCode="import fs from 'node:fs';import{database}from './src/db/index.ts';import{createAccount}from './src/services/auth.ts';const input=JSON.parse(fs.readFileSync(0,'utf8'));await createAccount(database,input.email,input.password,'admin');await database.close()"
  dc(project,['run','-T','--rm','--no-deps','app','node','--import','tsx','--input-type=module','-e',adminCode],JSON.stringify({email:adminEmail,password}))
  dc(project,['up','-d','--wait','--wait-timeout','120','app','proxy'])
  const cert=path.join(root,'root.crt');for(let i=0;i<30;i++){try{dc(project,['cp','proxy:/data/caddy/pki/authorities/local/root.crt',cert]);break}catch{await delay(500)}}ca=fs.readFileSync(cert);await ready()
  report.stackStarted=true
  report.runtime={node:dc(project,['exec','-T','app','node','--version']).trim(),postgres:dc(project,['exec','-T','db','postgres','--version']).trim()}
  assert.ok(report.runtime.node.startsWith('v22.'))
  assert.ok(report.runtime.postgres.includes('16.16'))
  dc(project,['exec','-T','--user','node','app','node','--input-type=module','-e',"import Database from 'better-sqlite3';const db=new Database(':memory:');if(db.prepare('SELECT 1 AS n').get().n!==1)process.exit(1);db.close()"])
  report.nativeSqliteBinding=true
  const uid=dc(project,['exec','-T','--user','node','app','id','-u']).trim();assert.equal(uid,'1000')
  assert.ok(dc(project,['exec','-T','app','fc-match','Noto Sans CJK SC']).includes('Noto'))
  dc(project,['exec','-T','--user','node','app','ffmpeg','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=320x240:r=10','-t','1','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart','/tmp/fixture.mp4'])
  // /tmp 为 tmpfs，Docker archive/cp 无法读取该挂载；以二进制 stdout 读取。
  const videoFile=path.join(root,'fixture.mp4');binary(project,['exec','-T','app','cat','/tmp/fixture.mp4'],videoFile,'output');const video=fs.readFileSync(videoFile)
  report.ffmpegAndFonts=true
  assert.equal((await request('/api/v1/dramas')).status,401)
  const admin=await login(adminEmail,password),users=[]
  for(const label of ['a','b']){
    const email=label+'@example.test';await api('/auth/register','POST',{email,password},undefined,201)
    const cookie=await login(email,password)
    assert.equal((await request('/api/v1/dramas','GET',undefined,cookie)).status,403)
    const company=await api('/platform/companies','POST',{name:'容器测试公司'+label,admin_email:email},admin,201)
    await api('/workspaces/switch','POST',{tenant_id:company.id},cookie)
    const drama=await api('/dramas','POST',{title:'容器测试项目'+label},cookie,201)
    const model=await api('/ai-configs','POST',{service_type:'image',provider:'openai',name:'仅测试配置',base_url:'http://127.0.0.1:9',api_key:'synthetic-docker-key-'+label,model:['gpt-image-1']},cookie,201)
    users.push({cookie,email,company,drama,model})
  }
  const [a,b]=users
  assert.equal((await api('/dramas','GET',undefined,admin)).items.length,0)
  assert.equal((await request('/api/v1/platform/users','GET',undefined,a.cookie)).status,403)
  for(const [own,foreign]of [[a,b],[b,a]]){
    assert.equal((await api('/dramas','GET',undefined,own.cookie)).items.length,1)
    for(const method of ['GET','PUT','DELETE'])assert.equal((await request('/api/v1/dramas/'+foreign.drama.id,method,method==='PUT'?{title:'bad'}:undefined,own.cookie)).status,404)
    assert.equal((await request('/api/v1/episodes','POST',{drama_id:foreign.drama.id,title:'bad'},own.cookie)).status,404)
    assert.equal((await request('/api/v1/tasks','POST',{type:'image',prompt:'不提交',config_id:foreign.model.id},own.cookie)).status,404)
    const models=JSON.stringify(await api('/ai-configs','GET',undefined,own.cookie));assert.ok(!models.includes('synthetic-docker-key-'))
  }
  const uploadedVideo=await upload('video',video,'video/mp4',a.cookie)
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9S8AAAAASUVORK5CYII=','base64')
  const uploadedImage=await upload('image',png,'image/png',a.cookie)
  const mediaPath=value=>'/'+String(value.path||value.url).replace(/^\//,'')
  const videoPath=mediaPath(uploadedVideo),imagePath=mediaPath(uploadedImage)
  for(const file of [videoPath,imagePath]){assert.equal((await request(file,'GET',undefined,a.cookie)).status,200);assert.equal((await request(file,'GET',undefined,b.cookie)).status,403);assert.equal((await request(file)).status,401)}
  const range=await request(videoPath,'GET',undefined,a.cookie,{Range:'bytes=0-31'});assert.equal(range.status,206);assert.equal(range.bytes.length,32);assert.ok(String(range.headers['content-range']).startsWith('bytes 0-31/'))
  assert.equal(digest((await request(videoPath,'GET',undefined,a.cookie)).bytes),digest(video))
  assert.equal((await request('/drama/'+a.drama.id)).status,200)
  assert.equal((await request('/api/v1/no-such-api','GET',undefined,a.cookie)).status,404)
  report.authenticationCompanyIsolationMediaRange=true
  report.browser=await checkBrowser({origin,email:a.email,password,title:'容器测试项目a',videoPath,root})
  const markerCode="import fs from'node:fs';fs.writeFileSync('/app/data/workspace/prompts/docker-validation.md','persistent-prompt');fs.mkdirSync('/app/data/workspace/skills/docker-validation',{recursive:true});fs.writeFileSync('/app/data/workspace/skills/docker-validation/SKILL.md','persistent-skill')"
  dc(project,['exec','-T','--user','node','app','node','--input-type=module','-e',markerCode])
  dc(project,['up','-d','--force-recreate','--wait','--wait-timeout','120','db','app','proxy']);await ready()
  const checkMarkers="const fs=require('fs');if(fs.readFileSync('/app/data/workspace/prompts/docker-validation.md','utf8')!=='persistent-prompt'||fs.readFileSync('/app/data/workspace/skills/docker-validation/SKILL.md','utf8')!=='persistent-skill')process.exit(1)"
  dc(project,['exec','-T','--user','node','app','node','-e',checkMarkers])
  assert.equal((await api('/dramas','GET',undefined,a.cookie)).items[0].id,a.drama.id)
  assert.equal(digest((await request(videoPath,'GET',undefined,a.cookie)).bytes),digest(video))
  report.recreationPreservesDatabaseSessionsMediaPromptsSkills=true
  console.log('全栈、公司隔离、媒体Range及重建持久化通过；开始专用测试卷备份。')
  const snapshotCode="import{database}from './src/db/index.ts';import{applicationTables}from './src/db/postgres-migrations.ts';import{getTableConfig}from 'drizzle-orm/sqlite-core';import{createHash}from 'node:crypto';const result={};for(const table of [...applicationTables.map(t=>getTableConfig(t).name),'auth_migrations','postgres_migrations','tenant_security']){const rows=await database.all('SELECT row_to_json(t) AS row FROM '+table+' t ORDER BY row_to_json(t)::text');result[table]={count:rows.length,digest:createHash('sha256').update(JSON.stringify(rows)).digest('hex')}}console.log(JSON.stringify(result));await database.close()"
  const snapshot=name=>JSON.parse(dc(name,['run','-T','--rm','--no-deps','app','node','--import','tsx','--input-type=module','-e',snapshotCode]).trim())
  const beforeBackup=snapshot(project)
  const backup=path.join(root,'backup');fs.mkdirSync(backup,{mode:0o700})
  dc(project,['stop','proxy','app'])
  const dump=path.join(backup,'database.dump')
  binary(project,['exec','-T','db','sh','-ec','export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl'],dump,'output')
  dc(project,['run','-T','--rm','--no-deps','--user','root','--entrypoint','/bin/sh','-v',backup+':/backup','app','-ec','tar -C /app/data -cpf /backup/app-data.tar .'])
  dc(project,['run','-T','--rm','--no-deps','--user','root','--entrypoint','/bin/sh','-v',backup+':/backup','proxy','-ec','tar -C /data -cpf /backup/caddy-data.tar .'])
  safeProject(restored)
  dc(restored,['up','-d','--wait','--wait-timeout','120','db'])
  binary(restored,['exec','-T','db','sh','-ec','export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --single-transaction --exit-on-error --no-owner --no-acl'],dump,'input')
  dc(restored,['run','-T','--rm','--no-deps','--user','root','--entrypoint','/bin/sh','-v',backup+':/backup:ro','app','-ec','tar -C /app/data --no-same-owner -xpf /backup/app-data.tar; chown -R node:node /app/data'])
  dc(restored,['run','-T','--rm','--no-deps','--user','root','--entrypoint','/bin/sh','-v',backup+':/backup:ro','proxy','-ec','tar -C /data -xpf /backup/caddy-data.tar'])
  dc(restored,['up','-d','--wait','--wait-timeout','120','app','proxy']);await ready()
  assert.deepEqual(snapshot(restored),beforeBackup,'恢复后所有表必须完整一致')
  report.allRestoredTablesMatch=true
  report.restoredTableCount=Object.keys(beforeBackup).length
  const restoredCookie=await login(a.email,password)
  assert.equal((await api('/dramas','GET',undefined,restoredCookie)).items[0].id,a.drama.id)
  assert.equal(digest((await request(videoPath,'GET',undefined,restoredCookie)).bytes),digest(video))
  dc(restored,['exec','-T','--user','node','app','node','-e',checkMarkers])
  const next=await api('/dramas','POST',{title:'恢复后新增'},restoredCookie,201);assert.ok(next.id>Math.max(a.drama.id,b.drama.id))
  await api('/auth/logout','POST',{},restoredCookie);assert.equal((await request('/api/v1/dramas','GET',undefined,restoredCookie)).status,401)
  report.volumeBackupRestoreAndSequence=true
  report.publicCertificateIssued=false;report.realModelsCalled=false
}catch(error){report.failed=error.message;throw error}finally{
  if(touched)for(const name of [restored,project]){try{dc(name,['down','--volumes'])}catch{report.cleanupFailure=true}}
  const remaining=docker(['ps','-a','--format','{{.ID}}']).trim().split('\n').filter(Boolean)
  report.existingContainersPreserved=baseline.every(id=>remaining.includes(id))
  fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,reportDirectory:path.relative(repo,root)},null,2))
  if(!report.existingContainersPreserved)throw Error('既有容器清单发生外部变化，请检查基线记录')
}
