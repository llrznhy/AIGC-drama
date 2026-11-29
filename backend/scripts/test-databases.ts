// 只连接显式的本机测试集群。为每轮测试创建随机的新数据库，结束后删除这些测试数据库。
import { Pool } from 'pg'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
function run(files: string[], env: NodeJS.ProcessEnv) {
  return new Promise<void>((resolve,reject) => {
    const child = spawn(process.execPath,['--import','tsx','--test',...files],{cwd:backend,env,stdio:'inherit',windowsHide:true})
    child.once('error',reject); child.once('exit',code=>code===0?resolve():reject(new Error('测试失败')))
  })
}
async function main() {
  if(process.versions.node.split('.')[0]!=='22')throw new Error('请使用 Node 22')
  const env = {...process.env, DB_DRIVER:'sqlite',TEST_DB_DRIVER:'sqlite',POSTGRES_URL:undefined,POSTGRES_IMPORT_TEST_URL:undefined,DOTENV_CONFIG_PATH:path.join(backend,'__test_no_env__')}
  await run(['tests/database-config.test.ts','tests/auth.test.ts','tests/auth-server.test.ts','tests/tenant.test.ts','tests/tenant-history.test.ts','tests/tenant-server.test.ts'],env)
  if(!process.env.POSTGRES_TEST_URL)throw new Error('SQLite 测试完成；尚未提供 POSTGRES_TEST_URL，PostgreSQL 测试未运行')
  const base = new URL(process.env.POSTGRES_TEST_URL)
  if(base.hostname!=='127.0.0.1' || base.pathname!=='/postgres')throw new Error('仅接受 127.0.0.1 上 postgres 管理库的显式 POSTGRES_TEST_URL')
  const pool = new Pool({connectionString:base.toString(),connectionTimeoutMillis:5000})
  const prefix = 'huobao_test_'+randomBytes(6).toString('hex'),names=[prefix,prefix+'_import',prefix+'_import_rollback']
  const created: string[]=[]
  try {
    for(const name of names){await pool.query(`CREATE DATABASE "${name}"`);created.push(name)}
    const business = new URL(base),imports = new URL(base);business.pathname='/'+names[0];imports.pathname='/'+names[1]
    await run(['tests/tenant-server.test.ts','tests/postgres-import.test.ts'],{...env,TEST_DB_DRIVER:'postgres',POSTGRES_URL:business.toString(),POSTGRES_IMPORT_TEST_URL:imports.toString()})
  }finally {
    for(const name of created)await pool.query(`DROP DATABASE "${name}" WITH (FORCE)`)
    await pool.end()
  }
}
main().catch(()=>{console.error('本地数据库验收失败（未输出连接凭据）；请查看上方测试结果。');process.exitCode=1})
