import { PASSWORD_HINT } from '../src/services/password-policy.js'
// 故意不加载 dotenv、不导入运行时 db/index，所有操作必须显式指定数据库路径。
import Database from 'better-sqlite3'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { migrateAuth, requireAuthMigration } from '../src/db/auth-migrations.js'
import { createAccount, accountCredentials } from '../src/services/auth.js'

import { hiddenPassword } from './password.js'

async function main() {
  const [command, file, extra] = process.argv.slice(2)
  if (!file || !['backup','migrate','init-admin'].includes(command)) throw new Error('用法：tsx scripts/auth-db.ts backup <数据库> <新备份路径> | migrate <数据库> | init-admin <数据库>')
  const dbFile = path.resolve(file)
  if (command === 'backup') {
    if (!extra || existsSync(path.resolve(extra)) || path.resolve(extra) === dbFile) throw new Error('请指定不存在的新备份路径')
    const db = new Database(dbFile, { readonly: true, fileMustExist: true })
    try { await db.backup(path.resolve(extra)) } finally { db.close() }
    console.log('数据库一致性备份完成')
    return
  }
  const db = new Database(dbFile, { fileMustExist: true })
  try {
    db.pragma('foreign_keys = ON')
    if (command === 'migrate') { migrateAuth(db); console.log('认证增量迁移完成'); return }
    requireAuthMigration(db)
    if (extra) throw new Error('管理员信息只能交互输入')
    console.log(PASSWORD_HINT)
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const email = await rl.question('管理员邮箱：')
    rl.close()
    const password = await hiddenPassword('管理员密码（不回显，至少 8 位）：')
    const confirm = await hiddenPassword('再次输入密码：')
    if (password !== confirm) throw new Error('两次密码不同')
    const value = accountCredentials({ email, password })
    await createAccount(db, value.email, value.password, 'admin')
    console.log('平台管理员已创建')
  } finally { db.close() }
}
main().catch(() => { console.error('操作失败：请检查命令、文件路径、迁移状态、输入格式或邮箱是否重复；未输出敏感错误详情。'); process.exitCode = 1 })
