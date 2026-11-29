// 仅供独立历史副本验收：只允许本机测试库，禁止任务恢复与外网连接。
import http from 'node:http'
import net from 'node:net'
import { syncBuiltinESMExports } from 'node:module'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.argv[2] || '')
const publicPort = Number(process.argv[3] || 15879), internalPort = publicPort + 1
const testUrl = new URL(process.env.POSTGRES_URL || 'http://invalid')
const tmp = realpathSync(path.resolve('../tmp')) + path.sep
if (!existsSync(root) || !realpathSync(root).startsWith(tmp) || testUrl.hostname !== '127.0.0.1' || !/^\/huobao_history_/.test(testUrl.pathname) || !Number.isInteger(publicPort) || publicPort < 1024 || publicPort > 65534) throw new Error('只允许工作区 tmp 内的独立历史验收环境及本机专用测试库')

// 即使误点页面，也不能向真实厂商发出网络请求；数据库和内部代理连接除外。
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (this: net.Socket, ...args: Parameters<typeof connect>) {
  let options: unknown = args[0]
  if (Array.isArray(options)) options = options[0]
  const record = options && typeof options === 'object' ? options as {host?:string;port?:number|string} : undefined
  const port = Number(record?.port ?? options), host = record?.host || (typeof args[1] === 'string' ? args[1] : 'localhost')
  if (!['127.0.0.1','localhost','::1'].includes(host) || ![Number(testUrl.port || 5432),internalPort].includes(port)) throw new Error('历史验收禁止外部网络连接')
  return Reflect.apply(connect,this,args)
} as typeof connect
syncBuiltinESMExports()
globalThis.fetch = async () => { throw new Error('历史验收禁止模型和外部 HTTP 请求') }
process.env.DB_DRIVER='postgres'
process.env.DOTENV_CONFIG_PATH=path.join(root,'no-env-file')
process.env.HUOBAO_SKIP_TASK_RECOVERY='1'
process.env.HOST='127.0.0.1'; process.env.PORT=String(internalPort)
process.env.HUOBAO_DATA_DIR=root; process.env.STORAGE_PATH=path.join(root,'static')
process.env.WORKSPACE_PATH=path.join(root,'workspace')
process.env.FRONTEND_DIST=path.resolve('../frontend/.output/public')
await import('../src/index.js')

const authWrites = new Set(['/api/v1/auth/login','/api/v1/auth/logout','/api/v1/workspaces/switch'])
http.createServer((req,res)=>{
  const url=new URL(req.url || '/',`http://127.0.0.1:${publicPort}`)
  if (!['GET','HEAD'].includes(req.method || '') && !(req.method==='POST' && authWrites.has(url.pathname))) {
    res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({code:403,message:'历史副本仅供只读验收，已禁用生成、恢复、配置测试和其他业务写入'}));return
  }
  const upstream=http.request({host:'127.0.0.1',port:internalPort,path:req.url,method:req.method,headers:req.headers},response=>{
    res.writeHead(response.statusCode || 502,response.headers);response.pipe(res)
  })
  upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end('验收后端暂不可用')})
  req.pipe(upstream)
}).listen(publicPort,'127.0.0.1',()=>console.log(`历史副本只读验收：http://127.0.0.1:${publicPort}/login；外部网络及任务恢复已禁用`))
