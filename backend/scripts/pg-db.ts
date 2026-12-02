import { PASSWORD_HINT } from '../src/services/password-policy.js'
// 不加载 .env，不导入运行时数据库。必须主动设置 POSTGRES_URL。
import { createInterface } from 'node:readline/promises'
import { postgresConnection } from '../src/db/connection.js'
import { migratePostgres, requirePostgresMigration, seedPostgres } from '../src/db/postgres-migrations.js'
import { importSqlite } from '../src/db/postgres-import.js'
import { createAccount, accountCredentials } from '../src/services/auth.js'
import { hiddenPassword } from './password.js'

async function main() {
  const [command, source, extra] = process.argv.slice(2)
  if (!['migrate','init-empty','init-admin','import','verify'].includes(command) || extra || (['import','verify'].includes(command) ? !source : source)) throw new Error('用法：pg-db migrate | init-empty | init-admin | import <SQLite一致性备份> | verify <相同备份>')
  if (!process.env.POSTGRES_URL) throw new Error('请显式提供 POSTGRES_URL')
  const db = await postgresConnection(process.env.POSTGRES_URL)
  try {
    if (command === 'migrate') { await migratePostgres(db); console.log('PostgreSQL 结构迁移完成（未导入/初始化业务数据）'); return }
    await requirePostgresMigration(db)
    if (command === 'import' || command === 'verify') { console.log(JSON.stringify(await importSqlite(source,db,command === 'verify'),null,2)); console.log('逐表、逐公司、主键、完整内容及关联校验通过；未输出敏感字段'); return }
    if (command === 'init-empty') {
      const rows = await db.get<{n:number}>('SELECT COUNT(*) AS n FROM tenants')
      if (rows?.n) throw new Error('目标非空，拒绝初始化')
      await seedPostgres(db); console.log('空环境初始化完成'); return
    }
    if (!await db.get('SELECT 1 FROM auth_migrations WHERE version=2')) throw new Error('请先导入 SQLite 备份，或对新空环境执行 init-empty')
    console.log(PASSWORD_HINT)
    const rl = createInterface({input:process.stdin,output:process.stdout})
    const email = await rl.question('管理员邮箱：'); rl.close()
    const password = await hiddenPassword('管理员密码（不回显，至少8位）：')
    if (password !== await hiddenPassword('再次输入密码：')) throw new Error('密码不一致')
    const input = accountCredentials({email,password})
    await createAccount(db,input.email,input.password,'admin')
    console.log('平台管理员已创建')
  } finally { await db.close() }
}
main().catch((error: unknown) => {
  let message = '操作失败：请检查命令、源库结构及目标是否为空；未输出连接或数据详情。'
  if (error instanceof Error) {
    if (error.message.startsWith('PostgreSQL 连接失败')) message = 'PostgreSQL 连接失败；请检查 POSTGRES_URL、TLS 和网络，未回退 SQLite。'
    else if (error.message === '请显式提供 POSTGRES_URL') message = error.message
    else if (error.message.startsWith('目标应用表非空')) message = '目标数据库非空，拒绝覆盖或重复导入。'
    else if (error.message.startsWith('目标存在其他应用表')) message = '目标存在其他应用表；请使用专用新空数据库。'
    else if (error.message.startsWith('PostgreSQL 尚未迁移')) message = 'PostgreSQL 尚未迁移；请先显式执行 pg-db migrate。'
    else if (error.message.startsWith('请先导入 SQLite')) message = '请先导入 SQLite 备份，或对新空环境执行 init-empty。'
  }
  console.error(message); process.exitCode=1
})
