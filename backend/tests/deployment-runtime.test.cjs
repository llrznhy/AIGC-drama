const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const code=fs.readFileSync(require('node:path').resolve('../docker/runtime-env.cjs'),'utf8')
test('容器密码文件正确编码，生产及管理命令不含密码参数',()=>{
  const password='synthetic@:#%20/?secret'
  let launch
  const errors=[]
  const processMock={env:{DB_DRIVER:'postgres',POSTGRES_PASSWORD_FILE:'/test-secret'},argv:['node','runtime-env.cjs','node','--import','tsx','scripts/pg-db.ts','migrate'],on(){},exitCode:0}
  vm.runInNewContext(code,{URL,process:processMock,console:{error:value=>errors.push(value)},require:name=>name==='node:fs'?{readFileSync:()=>password+'\n'}:{spawn:(command,args,options)=>{launch={command,args,options};return{on(){},kill(){}}}}})
  assert.deepEqual(errors,[]);assert.equal(launch.command,'gosu')
  assert.ok(!launch.args.join(' ').includes(password))
  const url=new URL(launch.options.env.POSTGRES_URL)
  assert.equal(decodeURIComponent(url.password),password)
  assert.equal(url.hostname,'db');assert.equal(url.pathname,'/huobao')
})
test('密码文件错误不输出密码或连接信息',()=>{
  const errors=[]
  const processMock={env:{DB_DRIVER:'postgres',POSTGRES_PASSWORD_FILE:'/missing'},argv:['node','runtime-env.cjs','node'],on(){},exitCode:0}
  vm.runInNewContext(code,{URL,process:processMock,console:{error:value=>errors.push(value)},require:()=>({readFileSync:()=>{throw Error('synthetic-sensitive-error')}})})
  assert.equal(processMock.exitCode,1);assert.equal(errors.length,1);assert.ok(!errors[0].includes('synthetic-sensitive-error'))
})
