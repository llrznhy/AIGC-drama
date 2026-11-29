// 对独立历史副本进行 HTTP + Edge 浏览器验收；不读取或输出真实登录密码。
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { postgresConnection } from '../src/db/connection.js'
import { createAccount, newSession } from '../src/services/auth.js'

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
async function main(){
  const root=path.resolve(process.argv[2] || ''),base='http://127.0.0.1:15879'
  const url=new URL(process.env.POSTGRES_URL || 'http://invalid')
  if(url.hostname!=='127.0.0.1'||!/^\/huobao_history_/.test(url.pathname)||!root.startsWith(path.resolve('../tmp')+path.sep))throw new Error('拒绝非本机独立验收环境')
  const db=await postgresConnection(url.toString())
  const baseline=JSON.parse(readFileSync(path.join(root,'report.json'),'utf8')) as {taskFingerprint:string}
  const password=randomBytes(24).toString('hex'),email='acceptance-'+randomBytes(5).toString('hex')+'@example.test'
  let adminId:string|undefined,memberToken:string|undefined,browser:ReturnType<typeof spawn>|undefined,socket:WebSocket|undefined
  const result:Record<string,unknown>={}
  try{
    const dramas=await db.all<{id:number;title:string}>('SELECT id,title FROM dramas WHERE tenant_id=?',['history-company'])
    assert.ok(dramas.length)
    const referenceRows=await db.all<{local_path:string|null}>('SELECT local_path FROM sys_task WHERE tenant_id=? UNION ALL SELECT merged_url AS local_path FROM video_merges WHERE tenant_id=? UNION ALL SELECT image_url AS local_path FROM characters WHERE tenant_id=? UNION ALL SELECT image_url AS local_path FROM scenes WHERE tenant_id=?',['history-company','history-company','history-company','history-company'])
    const media=[...new Set(referenceRows.map(row=>row.local_path).filter((value):value is string=>Boolean(value?.replace(/^\//,'').startsWith('static/'))))]
    const request=async(route:string,method='GET',body?:unknown,cookie?:string)=>fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)})
    assert.equal((await request('/api/v1/dramas')).status,401)
    adminId=await createAccount(db,email,password,'admin')
    const login=await request('/api/v1/auth/login','POST',{email,password});assert.equal(login.status,200)
    const cookie=login.headers.get('set-cookie')!.split(';')[0]
    const list=await request('/api/v1/dramas','GET',undefined,cookie);assert.equal(list.status,200)
    const detail=await request('/api/v1/dramas/'+dramas[0].id,'GET',undefined,cookie);assert.equal(detail.status,200)
    const configs=await request('/api/v1/ai-configs','GET',undefined,cookie);assert.equal(configs.status,200)
    const configText=await configs.text()
    for(const row of await db.all<{api_key:string}>('SELECT api_key FROM ai_service_configs'))if(row.api_key)assert.ok(!configText.includes(row.api_key),'模型配置响应不能包含真实密钥')
    result.modelResponsesRedacted=true
    let mediaPassed=0
    for(const relative of media){
      const file=relative.replace(/^\//,'');assert.ok(!file.includes('..'))
      assert.equal((await request('/'+file)).status,401)
      const response=await request('/'+file,'GET',undefined,cookie);assert.equal(response.status,200)
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),readFileSync(path.join(root,file)));mediaPassed++
    }
    assert.ok(mediaPassed);result.authorizedMediaByteChecks=mediaPassed
    const regular=await db.get<{id:string}>("SELECT id FROM users WHERE platform_role='user' LIMIT 1")
    if(regular){
      memberToken=await newSession(db,regular.id)
      const regularCookie='huobao_session='+memberToken
      assert.equal((await request('/api/v1/dramas','GET',undefined,regularCookie)).status,403)
      assert.equal((await request('/'+media[0]!.replace(/^\//,''),'GET',undefined,regularCookie)).status,403)
      result.originalRegularUserDeniedHistoricalData=true
    }
    for(const route of ['/api/v1/tasks','/api/v1/tasks/1/recover','/api/v1/ai-configs/test','/api/v1/agent/extractor/chat'])assert.equal((await request(route,'POST',{},cookie)).status,403)
    result.billableRequestsBlocked=true
    const edge=process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    if(!existsSync(edge))throw new Error('未安装 Edge，浏览器验收未运行')
    browser=spawn(edge,['--headless=new','--disable-gpu','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','--disable-extensions','--remote-debugging-port=15881','--remote-debugging-address=127.0.0.1','--user-data-dir='+path.join(root,'browser-profile'),'about:blank'],{stdio:'ignore',windowsHide:true})
    let wsUrl=''
    for(let i=0;i<80;i++){try{const tabs=await(await fetch('http://127.0.0.1:15881/json/list',{signal:AbortSignal.timeout(1000)})).json() as {type:string;webSocketDebuggerUrl:string}[];wsUrl=tabs.find(tab=>tab.type==='page')?.webSocketDebuggerUrl || ''}catch{/* 等待独立浏览器 */}if(wsUrl)break;await sleep(100)}
    assert.ok(wsUrl,'浏览器调试端口未就绪');socket=new WebSocket(wsUrl)
    await new Promise<void>((resolve,reject)=>{socket!.addEventListener('open',()=>resolve(),{once:true});socket!.addEventListener('error',()=>reject(new Error('浏览器连接失败')),{once:true})})
    let id=0,blocked=0
    const pending=new Map<number,{resolve:(value:Record<string,unknown>)=>void;reject:(error:Error)=>void}>()
    const call=(method:string,params:object={}):Promise<Record<string,unknown>>=>new Promise((resolve,reject)=>{const current=++id;pending.set(current,{resolve,reject});socket!.send(JSON.stringify({id:current,method,params}))})
    socket.addEventListener('message',event=>{
      const data=JSON.parse(String(event.data)) as {id?:number;result?:Record<string,unknown>;error?:unknown;method?:string;params?:{requestId:string;request:{url:string}}}
      if(data.id){const entry=pending.get(data.id);if(entry){pending.delete(data.id);data.error?entry.reject(new Error('浏览器协议调用失败')):entry.resolve(data.result || {})}}
      if(data.method==='Fetch.requestPaused'&&data.params){const requested=new URL(data.params.request.url);const allowed=requested.protocol==='data:'||requested.protocol==='about:'||requested.origin===base;const method=allowed?'Fetch.continueRequest':'Fetch.failRequest';if(!allowed)blocked++;void call(method,{requestId:data.params.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})})}
    })
    const evaluate=async(expression:string)=>{
      const response=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true}) as {result?:{value?:unknown};exceptionDetails?:unknown}
      if(response.exceptionDetails)throw new Error('浏览器验收脚本失败')
      return response.result?.value
    }
    const wait=async(expression:string)=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await sleep(100)}throw new Error('浏览器页面验收超时')}
    await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await call('Fetch.enable',{patterns:[{urlPattern:'*'}]})
    await call('Page.navigate',{url:base+'/login'});await wait("Boolean(document.querySelector('input[type=password]'))")
    await evaluate(`(()=>{const set=(selector,value)=>{const input=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))};set('input[type=email]',${JSON.stringify(email)});set('input[type=password]',${JSON.stringify(password)});document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));return true})()`)
    await wait(`location.pathname==='/' && document.body.innerText.includes(${JSON.stringify(dramas[0].title)})`)
    result.browserAdminLoginAndHistoricalProject=true
    const cookies=await call('Network.getCookies',{urls:[base]}) as {cookies?:{name:string;httpOnly:boolean}[]}
    assert.ok(cookies.cookies?.some(value=>value.name==='huobao_session'&&value.httpOnly));result.browserHttpOnlyCookie=true
    await call('Page.reload',{ignoreCache:true});await wait(`location.pathname==='/' && document.body.innerText.includes(${JSON.stringify(dramas[0].title)})`);result.browserRefreshKeepsSession=true
    await call('Page.navigate',{url:base+'/drama/'+dramas[0].id});await wait(`location.pathname==='/drama/${dramas[0].id}' && document.body.innerText.includes(${JSON.stringify(dramas[0].title)})`);result.browserHistoricalProjectDetail=true
    const image=media.find(value=>/\.(png|jpe?g|webp)(?:\?|$)/i.test(value))
    assert.ok(image)
    assert.equal(await evaluate(`new Promise(resolve=>{const image=new Image();image.onload=()=>resolve(image.naturalWidth>0);image.onerror=()=>resolve(false);image.src=${JSON.stringify('/'+image.replace(/^\//,''))}})`),true);result.browserHistoricalImageDecoded=true
    const video=media.find(value=>/\.mp4$/i.test(value));assert.ok(video)
    assert.equal(await evaluate(`new Promise(resolve=>{const video=document.createElement('video');video.preload='metadata';video.onloadedmetadata=()=>resolve(video.videoWidth>0 && video.duration>0);video.onerror=()=>resolve(false);video.src=${JSON.stringify('/'+video.replace(/^\//,''))};setTimeout(()=>resolve(false),8000)})`),true);result.browserHistoricalVideoMetadata=true
    await evaluate("(()=>{const button=[...document.querySelectorAll('button')].find(value=>value.textContent.includes('退出登录'));if(!button)throw Error('logout');button.click();return true})()")
    await wait("location.pathname==='/login'");result.browserLogout=true
    assert.equal((await request('/api/v1/auth/logout','POST',{},cookie)).status,200)
    assert.equal((await request('/api/v1/dramas','GET',undefined,cookie)).status,401)
    result.sessionRevoked=true;result.externalBrowserRequestsBlocked=blocked
    const tasks=await db.all('SELECT * FROM sys_task ORDER BY id')
    assert.equal(createHash('sha256').update(JSON.stringify(tasks)).digest('hex'),baseline.taskFingerprint)
    result.historicalTasksUnchanged=true
    writeFileSync(path.join(root,'browser-report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))
  }finally{
    socket?.close();browser?.kill()
    if(memberToken)await db.run('DELETE FROM user_sessions WHERE token_hash=?',[createHash('sha256').update(memberToken).digest('hex')])
    if(adminId)await db.transaction(async tx=>{await tx.run('DELETE FROM user_sessions WHERE user_id=?',[adminId!]);await tx.run('DELETE FROM tenant_memberships WHERE user_id=?',[adminId!]);await tx.run('DELETE FROM users WHERE id=?',[adminId!])})
    await db.close()
  }
}
main().catch(()=>{console.error('历史浏览器验收失败（未输出账号密码、响应内容或模型密钥）。');process.exitCode=1})
