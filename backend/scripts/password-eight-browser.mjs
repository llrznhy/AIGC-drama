// 只对既有隔离环境做本次密码/注册页验收；密码不输出或写入报告。
import fs from 'node:fs'
import path from 'node:path'
import {randomBytes,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {checkBrowser} from './docker-demo-browser.mjs'
const root=path.resolve(process.argv[2]||'')
assert.ok(root.startsWith(path.resolve('../tmp')+path.sep)&&path.basename(root).startsWith('xiaoban-business-'))
const {port}=JSON.parse(fs.readFileSync(path.join(root,'environment.json'))),origin='http://127.0.0.1:'+port
const credentialFile=path.join(root,'credentials.json'),before=createHash('sha256').update(fs.readFileSync(credentialFile)).digest('hex')
const existing=JSON.parse(fs.readFileSync(credentialFile))['a-admin']
const report=await checkBrowser({origin,...existing,title:'示例｜晚归的灯',root:path.join(root,'password-eight-browser'),inspect:async({call,evaluate,wait})=>{
 const navigate=async route=>{await call('Page.navigate',{url:origin+route});await wait("Boolean(document.querySelector('input[type=password]'))")}
 const fill=async(email,password,confirm)=>evaluate(`(()=>{const values=[${JSON.stringify(email)},${JSON.stringify(password)},${JSON.stringify(confirm)}];const fields=[...document.querySelectorAll('form input')];fields.forEach((input,i)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,values[i]||'');input.dispatchEvent(new Event('input',{bubbles:true}))});document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));return true})()`)
 await evaluate("fetch('/api/v1/auth/logout',{method:'POST'}).then(()=>true)")
 await navigate('/register')
 assert.equal(await evaluate("document.body.innerText.includes('256')"),false)
 assert.equal(await evaluate("document.querySelector('input[type=password]').minLength"),8)
 const email='eight-'+randomBytes(6).toString('hex')+'@xiaoban.test',password='Aa1!'+randomBytes(2).toString('hex')
 await fill(email,password.slice(0,7),password.slice(0,7));await wait("document.querySelector('.auth-error')?.innerText.includes('至少8位')")
 await fill(email,'abcdefgh','abcdefgh');await wait("document.querySelector('.auth-error')?.innerText.includes('至少三类')")
 await fill(email,password,password+'x');await wait("document.querySelector('.auth-error')?.innerText.includes('两次密码不一致')")
 const long='界'.repeat(84)+'Aa1!x'
 await fill(email,long,long);await wait("document.querySelector('.auth-error')?.innerText==='密码过长，请缩短后重试'")
 await evaluate("localStorage.setItem('huobao:locale','en');true");await navigate('/register')
 await wait("document.body.innerText.includes('At least 8 characters')")
 await fill(email,long,long);await wait("document.querySelector('.auth-error')?.innerText.includes('Password is too long')")
 assert.equal(await evaluate("document.body.innerText.includes('256')"),false)
 await evaluate("localStorage.setItem('huobao:locale','zh');true");await navigate('/register')
 await fill(email,password,password);await wait("document.body.innerText.includes('账号已创建')")
 await navigate('/login');await fill(email,password);await wait("location.pathname==='/workspace-pending'")
 await evaluate("fetch('/api/v1/auth/logout',{method:'POST'}).then(()=>true)")
 await navigate('/login');await fill(existing.email,existing.password);await wait("location.pathname==='/'&&document.body.innerText.includes('晚归的灯')")
 return {sevenRejected:true,eightRegistrationAndLogin:true,categoriesMessage:true,mismatchMessage:true,multibyteLongMessage:true,englishCopy:true,noTechnicalRuleParagraph:true,existingAccountLogin:true,waitingMembershipPreserved:true}
}})
assert.equal(createHash('sha256').update(fs.readFileSync(credentialFile)).digest('hex'),before)
fs.writeFileSync(path.join(root,'password-eight-report.json'),JSON.stringify(report,null,2))
console.log('8 位注册页面及真实业务浏览器验收通过；临时凭据文件未修改。')
