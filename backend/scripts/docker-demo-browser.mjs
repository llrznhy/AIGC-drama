// 临时浏览器只访问本机验收源；证书例外仅作用于该进程，不安装系统 CA。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export async function checkBrowser({origin,email,password,title,videoPath,root,inspect}){
  const edge=process.env.EDGE_TEST_BIN || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  if(!fs.existsSync(edge))return {verified:false,reason:'没有可用测试浏览器'}
  const profile=path.join(root,'browser-profile')
  const child=spawn(edge,['--headless=new','--disable-gpu','--disable-background-networking','--disable-sync','--no-first-run','--disable-extensions','--autoplay-policy=no-user-gesture-required','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true})
  let socket
  try{
    const active=path.join(profile,'DevToolsActivePort');for(let i=0;i<100&&!fs.existsSync(active);i++)await sleep(100)
    assert.ok(fs.existsSync(active),'浏览器未就绪')
    const port=fs.readFileSync(active,'utf8').split('\n')[0].trim()
    const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()
    socket=new WebSocket(tabs.find(tab=>tab.type==='page').webSocketDebuggerUrl)
    await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
    let id=0;const pending=new Map()
    const call=(method,params={})=>new Promise((resolve,reject)=>{const current=++id;const timeout=setTimeout(()=>{pending.delete(current);reject(Error('浏览器协议超时'))},15000);pending.set(current,{resolve:value=>{clearTimeout(timeout);resolve(value)},reject:error=>{clearTimeout(timeout);reject(error)}});socket.send(JSON.stringify({id:current,method,params}))})
    socket.addEventListener('message',event=>{const data=JSON.parse(String(event.data));if(data.id){const p=pending.get(data.id);if(p){pending.delete(data.id);data.error?p.reject(Error('浏览器协议失败')):p.resolve(data.result||{})}}if(data.method==='Fetch.requestPaused'){const target=new URL(data.params.request.url);const allowed=target.origin===origin||['about:','data:','blob:'].includes(target.protocol);void call(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId:data.params.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})}).catch(()=>{})}})
    const evaluate=async expression=>{const response=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(response.exceptionDetails)throw Error('浏览器脚本失败');return response.result?.value}
    const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await sleep(100)}throw Error('浏览器状态超时')}
    await call('Page.enable');await call('Runtime.enable');await call('Security.enable')
    if(origin.startsWith('https:'))await call('Security.setIgnoreCertificateErrors',{ignore:true})
    await call('Fetch.enable',{patterns:[{urlPattern:'*'}]})
    await call('Page.navigate',{url:origin+'/login'});await wait("Boolean(document.querySelector('input[type=password]'))")
    await evaluate(`(()=>{for(const [type,value]of [['email',${JSON.stringify(email)}],['password',${JSON.stringify(password)}]]){const input=document.querySelector('input[type='+type+']');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));return true})()`)
    await wait(`location.pathname==='/' && document.body.innerText.includes(${JSON.stringify(title)})`)
    await call('Page.reload',{ignoreCache:true});await wait(`location.pathname==='/' && document.body.innerText.includes(${JSON.stringify(title)})`)
    if(videoPath){
      const playback=await evaluate(`new Promise(resolve=>{const video=document.createElement('video');video.muted=true;video.preload='auto';document.body.append(video);video.onerror=()=>resolve(false);video.onloadedmetadata=async()=>{try{await video.play();setTimeout(()=>{if(!video.videoWidth||video.currentTime<=0)return resolve(false);video.onseeked=()=>resolve(video.currentTime>=0.5);video.currentTime=0.6},350)}catch{resolve(false)}};video.src=${JSON.stringify(videoPath)};setTimeout(()=>resolve(false),8000)})`)
      assert.equal(playback,true,'容器视频未能实际播放或跳转')
    }
    const additional=inspect?await inspect({evaluate,wait,call}):{}
    await evaluate("(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('退出登录'));if(!button)throw Error('退出入口');button.click();return true})()")
    await wait("location.pathname==='/login'")
    return {verified:true,loginAndRefresh:true,videoPlaybackAndSeek:!!videoPath,logout:true,temporaryLocalCAException:origin.startsWith('https:'),...additional}
  }finally{
    if(socket?.readyState===WebSocket.OPEN){socket.send(JSON.stringify({id:999999,method:'Browser.close'}));await sleep(200);socket.close()}
    if(child.exitCode===null)child.kill()
  }
}
