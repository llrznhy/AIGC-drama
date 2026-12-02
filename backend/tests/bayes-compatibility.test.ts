// 验证本仓库已经实现的兼容协议，不证明 Bayes 当前线上模型清单或可用性。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {randomBytes} from 'node:crypto'
import {createOpenAI} from '@ai-sdk/openai'
import {OpenAIImageAdapter} from '../src/services/adapters/openai-image.js'
import {VolcEngineVideoAdapter} from '../src/services/adapters/volcengine-video.js'
import {rememberSecret,redactSecrets} from '../src/utils/secrets.js'

test('已确认的文本、图片与兼容视频协议经本机模拟服务验证',async()=>{
 const key=randomBytes(24).toString('hex'),seen:{url:string;body:string;type:string}[]=[]
 const server=http.createServer((req,res)=>{
  let body='';req.on('data',c=>body+=c);req.on('end',()=>{
   res.setHeader('Content-Type','application/json')
   if(req.headers.authorization!=='Bearer '+key){res.writeHead(401);res.end(JSON.stringify({error:{message:'模拟鉴权拒绝',type:'invalid_api_key'}}));return}
   seen.push({url:req.url||'',body,type:String(req.headers['content-type']||'')})
   if(req.url==='/v1/chat/completions'){res.end(JSON.stringify({id:'mock-chat',object:'chat.completion',created:0,model:'deepseek-v4-pro',choices:[{index:0,message:{role:'assistant',content:'模拟文本完成'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}));return}
   if(req.url?.includes('/images/')){res.end(JSON.stringify({data:[{b64_json:'c3ludGhldGlj'}]}));return}
   if(req.url==='/videos'){res.end(JSON.stringify({id:'mock/task-1'}));return}
   if(req.url==='/videos/mock-failed'){res.end(JSON.stringify({status:'failed',error:{code:'MOCK_REJECTED',message:'模拟内容拒绝 '+key}}));return}
   res.end(JSON.stringify({status:'completed',video_url:'http://127.0.0.1/mock-only.mp4'}))
  })
 })
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(server.address() as {port:number}).port
 try{
  const model=createOpenAI({baseURL:base+'/v1',apiKey:key}).chat('deepseek-v4-pro')
  const text=await model.doGenerate({prompt:[{role:'user',content:[{type:'text',text:'仅测试'}]}]})
  assert.ok(text.content.some(part=>part.type==='text'&&part.text==='模拟文本完成'))
  assert.equal(JSON.parse(seen[0].body).model,'deepseek-v4-pro')
  await assert.rejects(async()=> await createOpenAI({baseURL:base+'/v1',apiKey:'synthetic-wrong'}).chat('deepseek-v4-pro').doGenerate({prompt:[{role:'user',content:[{type:'text',text:'test'}]}]}),/模拟鉴权拒绝/)
  const image=new OpenAIImageAdapter(),video=new VolcEngineVideoAdapter()
  const imageConfig={baseUrl:base,apiKey:key,model:'gpt-image-2',provider:'openai'}
  const post=async(request:ReturnType<typeof image.buildGenerateRequest>)=>{
   const response=await fetch(request.url,{method:request.method,headers:request.headers,body:request.body instanceof FormData?request.body:request.body===undefined?undefined:JSON.stringify(request.body)})
   assert.equal(response.status,200);return response.json()
  }
  const result=await post(image.buildGenerateRequest(imageConfig,{id:1,prompt:'mock image'}));assert.equal(image.parseGenerateResponse(result).isAsync,false)
  assert.equal(seen.at(-1)?.url,'/v1/images/generations');assert.equal((await post(image.buildGenerateRequest(imageConfig,{id:1,prompt:'mock edit',referenceImages:JSON.stringify(['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9S8AAAAASUVORK5CYII='])}))).data.length,1)
  assert.equal(seen.at(-1)?.url,'/v1/images/edits');assert.match(seen.at(-1)!.type,/multipart\/form-data; boundary=/)
  // 合成 Seedream 名称仅验证前缀分支，不作为可用生产模型名。
  const seed=image.buildGenerateRequest({...imageConfig,model:'doubao-seedream-fixture'},{id:1,prompt:'test'})
  assert.ok(!('size' in seed.body)&&!('n' in seed.body)&&!('response_format' in seed.body))
  await post(seed)
  const videoConfig={...imageConfig,provider:'volcengine',model:'doubao-seedance-2.0'}
  const generate=video.buildGenerateRequest(videoConfig,{id:1,prompt:'mock video',referenceImageUrls:JSON.stringify(['https://example.invalid/not-fetched.png'])})
  assert.equal(generate.url,base+'/videos');assert.equal(generate.body.mode,'text-to-video');assert.ok(!('content'in generate.body))
  const task=video.parseGenerateResponse(await post(generate));assert.equal(task.taskId,'mock/task-1')
  const poll=video.buildPollRequest(videoConfig,task.taskId!);assert.equal(poll.url,base+'/videos/mock%2Ftask-1');assert.equal(video.parsePollResponse(await post(poll)).status,'completed')
  assert.equal(video.parsePollResponse({status:'processing'}).status,'processing')
  rememberSecret(key)
  const error=redactSecrets(video.parsePollResponse(await post(video.buildPollRequest(videoConfig,'mock-failed'))))
  assert.equal(error.status,'failed');assert.match(error.error,/MOCK_REJECTED/);assert.ok(!JSON.stringify(error).includes(key))
  assert.throws(()=>video.buildGenerateRequest({...videoConfig,model:'unsupported-fixture'},{id:1,prompt:'test'}),/不支持/)
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()))}
})
