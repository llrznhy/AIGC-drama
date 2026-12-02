import fs from 'node:fs'
import path from 'node:path'
import {checkBrowser} from './docker-demo-browser.mjs'
import assert from 'node:assert/strict'
const root=path.resolve(process.argv[2]||'')
assert.ok(root.startsWith(path.resolve('../tmp')+path.sep)&&path.basename(root).startsWith('xiaoban-business-'))
const {port}=JSON.parse(fs.readFileSync(path.join(root,'environment.json'))),origin='http://127.0.0.1:'+port
const credentials=JSON.parse(fs.readFileSync(path.join(root,'credentials.json')))
const results={}
for(const name of ['a-admin','a-member']){
 results[name]=await checkBrowser({origin,...credentials[name],title:'示例｜晚归的灯',root:path.join(root,name),inspect:async({call,evaluate,wait})=>{
  await call('Page.navigate',{url:origin+'/company'});await wait("document.body.innerText.includes('验收公司 A')")
  if(name==='a-admin'){
   await evaluate("window.alert=t=>window.__demoResult=t;[...document.querySelectorAll('button')].find(b=>b.textContent.includes('准备原创示例')).click();true")
   await wait("Boolean(window.__demoResult?.includes('示例已存在'))")
  }else assert.equal(await evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('准备原创示例'))"),false)
  await call('Page.navigate',{url:origin+'/settings'});await wait("Boolean(document.querySelector('.settings-layout'))")
  assert.ok(await evaluate("document.querySelectorAll('.settings-nav .nav-item').length>=5"))
  await call('Page.navigate',{url:origin+'/'});await wait("Boolean(document.querySelector('.project-card'))")
  await evaluate("document.querySelector('.driver-popover-close-btn')?.click();document.querySelector('.tour-help-btn').click();true")
  await wait("Boolean(document.querySelector('.driver-popover'))")
  await evaluate("document.querySelector('.driver-popover-close-btn')?.click();true")
  await call('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(root,name+'-home.png'),Buffer.from(r.data,'base64')))
  await evaluate("document.querySelector('.project-card').click();true");await wait("location.pathname.startsWith('/drama/')")
  await wait("document.body.innerText.includes('晚归的灯')")
  // 回首页保留退出入口；编辑权限由真实 HTTP 验收独立检查。
  await call('Page.navigate',{url:origin+'/'});await wait("Boolean(document.querySelector('.project-card'))")
  return {companyPage:true,templateControl:name==='a-admin'?'idempotentClick':'hidden',settingsLayout:true,helpPopover:true,templateDetail:true}
 }})
}
fs.writeFileSync(path.join(root,'browser-report.json'),JSON.stringify(results,null,2));console.log('真实业务浏览器登录/刷新/退出、模板入口、设置和帮助通过')
