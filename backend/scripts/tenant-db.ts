// 显式指定数据库，不加载 .env、不导入运行时服务。
import Database from 'better-sqlite3'
import { migrateTenants } from '../src/db/tenant-migrations.js'
const [command, file] = process.argv.slice(2)
try {
  if (command !== 'migrate' || !file) throw new Error('用法：node --import tsx scripts/tenant-db.ts migrate <数据库路径>')
  const db = new Database(file, { fileMustExist: true })
  try { migrateTenants(db) } finally { db.close() }
  console.log('公司租户增量迁移完成，原有数据保留在默认历史公司')
} catch { console.error('迁移失败，请检查路径、第一阶段迁移和业务表是否完整；事务已回滚'); process.exitCode = 1 }
