// 显式补验 Linux 运维脚本和真实容器 TTY。只创建合成数据和专用项目。
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
const context=process.env.DOCKER_TEST_CONTEXT||'desktop-linux',image=process.env.DOCKER_TEST_IMAGE
if(!image||!/^[a-z0-9/_.:-]+$/i.test(image))throw Error('请显式指定 DOCKER_TEST_IMAGE')
const controller=process.env.DOCKER_OPS_CONTROLLER_IMAGE||'huobao-ops-controller:local-validation'
if(!/^[a-z0-9/_.:-]+$/i.test(controller))throw Error('测试控制器镜像名无效')
const id=randomBytes(6).toString('hex'),project='huobao-ops-'+id,restored='huobao-restore-ops-'+id
const root=path.join(repo,'tmp','docker-ops-'+id),result={}
fs.mkdirSync(path.join(root,'deploy'),{recursive:true})
// Docker Desktop 的宿主机共享目录；原生 Linux 则直接使用绝对路径。
const linuxRoot=process.platform==='win32'?'/run/desktop/mnt/host/'+root[0].toLowerCase()+root.slice(2).replaceAll('\\','/'):root
function docker(args,input){try{return execFileSync('docker',['--context',context,...args],{encoding:'utf8',input,cwd:repo,stdio:['pipe','pipe','pipe'],maxBuffer:10*1024*1024})}catch(e){fs.appendFileSync(path.join(root,'private-error.log'),String(e.stderr||e.message));throw Error('独立运维验收命令失败；详情见本轮私有日志')}}
const dc=(name,args)=>docker(['compose','--env-file',path.join(root,'deploy/demo.env'),'-f',path.join(root,'docker-compose.yml'),'-p',name,...args])
const baseline=docker(['ps','-aq']).trim().split('\n').filter(Boolean)
const host=JSON.parse(docker(['context','inspect',context,'--format','{{json .Endpoints.docker.Host}}']))
const socketPath=host.startsWith('npipe:')?host.slice('npipe:'.length).replaceAll('/','\\').replace(/^\\+/, '\\\\'):host.replace(/^unix:\/\//,'')
function api(route,body){return new Promise((resolve,reject)=>{const req=http.request({socketPath,path:route,method:body?'POST':'GET',headers:{'Content-Type':'application/json'}},res=>{let text='';res.on('data',part=>text+=part);res.on('end',()=>{try{assert.ok(res.statusCode<300);resolve(JSON.parse(text))}catch{reject(Error('测试 Docker API 返回异常'))}})});req.on('error',reject);req.end(body?JSON.stringify(body):undefined)})}
async function initAdminTTY(container,email,password){
  const exec=await api('/containers/'+container+'/exec',{AttachStdin:true,AttachStdout:true,AttachStderr:true,Tty:true,Cmd:['/app/entrypoint.sh','node','--import','tsx','scripts/pg-db.ts','init-admin']})
  const output=await new Promise((resolve,reject)=>{
    let stream,text='',stage=0
    const timer=setTimeout(()=>{stream?.destroy();reject(Error('管理员 TTY 验收超时'))},30000)
    const req=http.request({socketPath,path:'/exec/'+exec.Id+'/start',method:'POST',headers:{'Content-Type':'application/json',Connection:'Upgrade',Upgrade:'tcp'}},()=>{clearTimeout(timer);reject(Error('Docker TTY 未进入交互模式'))})
    req.on('upgrade',(_res,socket,head)=>{
      stream=socket
      const receive=part=>{text+=part.toString('utf8');if(stage===0&&text.includes('管理员邮箱：')){stage++;socket.write(email+'\r')}else if(stage===1&&text.includes('至少8位）：')){stage++;socket.write(password+'\r')}else if(stage===2&&text.includes('再次输入密码：')){stage++;socket.write(password+'\r')}}
      socket.on('data',receive);socket.on('error',()=>{clearTimeout(timer);reject(Error('管理员 TTY 连接失败'))});socket.on('end',()=>{clearTimeout(timer);resolve(text)});if(head.length)receive(head)
    })
    req.on('error',()=>{clearTimeout(timer);reject(Error('Docker TTY 启动失败'))});req.end(JSON.stringify({Detach:false,Tty:true}))
  })
  assert.ok(!output.includes(password),'密码意外回显')
  assert.ok(output.includes('平台管理员已创建'),'管理员命令未成功')
  assert.equal((await api('/exec/'+exec.Id+'/json')).ExitCode,0)
}
function linux(command){return docker(['run','--rm','--network','none','-v','/var/run/docker.sock:/var/run/docker.sock','-v',root+':'+linuxRoot,'-w',linuxRoot,'--entrypoint','sh',controller,'-ec',command])}
let touched=false
try{
  for(const name of [project,restored]){assert.equal(docker(['ps','-aq','--filter','label=com.docker.compose.project='+name]).trim(),'');assert.equal(docker(['volume','ls','-q','--filter','label=com.docker.compose.project='+name]).trim(),'')}
  const config=JSON.parse(docker(['compose','--env-file','deploy/demo.env.example','-f','docker-compose.yml','config','--format','json']))
  config.name=project
  for(const entries of [config.volumes,config.networks,config.secrets])for(const item of Object.values(entries||{}))delete item.name
  config.services.app.image=image;delete config.services.app.build
  config.services.app.environment.PUBLIC_ORIGIN='https://localhost';config.services.app.environment.PUBLIC_BASE_URL='https://localhost';config.services.app.environment.HUOBAO_SKIP_TASK_RECOVERY='1'
  // 无真实模型配置；本轮未提交任何生成任务，代理不对外发布端口。
  config.services.proxy.ports=[]
  config.services.proxy.volumes=config.services.proxy.volumes.map(v=>v.target==='/etc/caddy/Caddyfile'?{...v,source:linuxRoot+'/deploy/Caddyfile'}:v)
  config.secrets.postgres_password.file=linuxRoot+'/deploy/secrets/postgres_password'
  for(const service of Object.values(config.services))service.restart='no'
  fs.writeFileSync(path.join(root,'docker-compose.yml'),JSON.stringify(config,null,2))
  fs.writeFileSync(path.join(root,'deploy/demo.env'),'# synthetic test only\n')
  for(const file of ['backup.sh','restore.sh','init-secrets.sh','Caddyfile'])fs.copyFileSync(path.join(repo,'deploy',file),path.join(root,'deploy',file))
  // 临时控制器只用于运行原脚本；生产 Compose 不挂载 Docker Socket。
  linux('git init -q; git -c user.name=fixture -c user.email=fixture@example.test commit -q --allow-empty -m fixture; sh deploy/init-secrets.sh')
  assert.ok(linux('if sh deploy/init-secrets.sh; then exit 1; fi; echo rejected').includes('rejected'))
  console.log('独立 Linux 运维项目：'+project)
  touched=true
  dc(project,['up','-d','--wait','db'])
  for(const command of ['migrate','init-empty'])dc(project,['run','-T','--rm','--no-deps','app','node','--import','tsx','scripts/pg-db.ts',command])
  dc(project,['up','-d','--wait','app'])
  const container=dc(project,['ps','-q','app']).trim(),email='tty@example.test',password=randomBytes(24).toString('hex')+'Aa1!'
  await initAdminTTY(container,email,password)
  result.interactiveAdminCreatedWithoutEcho=true
  const seed="const fs=require('fs');fs.writeFileSync('/app/data/static/ops-fixture.txt','synthetic-media');fs.writeFileSync('/app/data/workspace/prompts/ops-fixture.md','synthetic-prompt');fs.mkdirSync('/app/data/workspace/skills/ops-fixture',{recursive:true});fs.writeFileSync('/app/data/workspace/skills/ops-fixture/SKILL.md','synthetic-skill')"
  dc(project,['exec','-T','--user','node','app','node','-e',seed])
  const snapshot="import{database}from './src/db/index.ts';import{applicationTables}from './src/db/postgres-migrations.ts';import{getTableConfig}from 'drizzle-orm/sqlite-core';import{createHash}from 'node:crypto';const summary={};for(const table of [...applicationTables.map(t=>getTableConfig(t).name),'auth_migrations','postgres_migrations','tenant_security']){const rows=await database.all('SELECT row_to_json(t) AS row FROM '+table+' t ORDER BY row_to_json(t)::text');summary[table]={count:rows.length,digest:createHash('sha256').update(JSON.stringify(rows)).digest('hex')}}console.log(JSON.stringify(summary));await database.close()"
  const read=name=>JSON.parse(dc(name,['run','-T','--rm','--no-deps','app','node','--import','tsx','--input-type=module','-e',snapshot]).trim())
  const before=read(project)
  linux(`sh deploy/backup.sh '${linuxRoot}/backup' '${project}'`)
  result.fullLinuxBackupScript=true
  assert.ok(linux(`if sh deploy/backup.sh '${linuxRoot}/backup' '${project}'; then exit 1; fi; echo rejected`).includes('rejected'))
  linux(`sh deploy/restore.sh '${linuxRoot}/backup' '${restored}'`)
  assert.deepEqual(read(restored),before)
  result.fullLinuxRestoreScript=true;result.restoredTableCount=Object.keys(before).length
  assert.ok(linux(`if sh deploy/restore.sh '${linuxRoot}/backup' '${restored}'; then exit 1; fi; echo rejected`).includes('rejected'))
  const verify="const fs=require('fs');for(const [p,v]of [['/app/data/static/ops-fixture.txt','synthetic-media'],['/app/data/workspace/prompts/ops-fixture.md','synthetic-prompt'],['/app/data/workspace/skills/ops-fixture/SKILL.md','synthetic-skill']])if(fs.readFileSync(p,'utf8')!==v)process.exit(1)"
  dc(restored,['run','-T','--rm','--no-deps','app','node','-e',verify])
  const auth="import{database}from './src/db/index.ts';import{verifyPassword}from './src/services/auth.ts';let raw='';for await(const c of process.stdin)raw+=c;const p=JSON.parse(raw);const u=await database.get('SELECT password_hash,platform_role FROM users WHERE email=?',[p.email]);if(!u||u.platform_role!=='admin'||!await verifyPassword(p.password,u.password_hash))process.exitCode=1;await database.close()"
  docker(['compose','--env-file',path.join(root,'deploy/demo.env'),'-f',path.join(root,'docker-compose.yml'),'-p',restored,'run','-T','--rm','--no-deps','app','node','--import','tsx','--input-type=module','-e',auth],JSON.stringify({email,password}))
  result.restoredAdminPasswordAndFiles=true;result.overwriteGuards=true
  console.log('管理员隐藏输入、完整 Linux 备份恢复及覆盖拒绝检查通过。')
}catch(e){result.failed=e.message;throw e}finally{
  if(touched)for(const name of [restored,project]){try{dc(name,['down','--volumes'])}catch{result.cleanupFailure=true}}
  const remaining=docker(['ps','-aq']).trim().split('\n').filter(Boolean)
  result.existingContainersPreserved=baseline.every(id=>remaining.includes(id))
  fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(result,null,2))
  console.log(JSON.stringify({...result,reportDirectory:path.relative(repo,root)},null,2))
  assert.ok(result.existingContainersPreserved)
}
