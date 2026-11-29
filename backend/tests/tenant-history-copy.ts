// 只读源库并通过 SQLite backup 生成临时副本；只在副本迁移，不启动服务或恢复真实任务。
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { migrateTenants, TENANT_TABLES, HISTORY_TENANT } from '../src/db/tenant-migrations.js'

async function main() {
  const sourceFile = process.argv[2]
  if (!sourceFile) throw new Error('请显式指定第一阶段数据库路径')
  const dir = mkdtempSync(path.join(tmpdir(), 'huobao-history-copy-'))
  try {
    const source = new Database(sourceFile, { readonly: true, fileMustExist: true })
    const targetFile = path.join(dir, 'copy.sqlite3')
    try { await source.backup(targetFile) } finally { source.close() }
    const copy = new Database(targetFile)
    try {
      const snapshots = new Map<string, unknown>()
      for (const table of TENANT_TABLES) {
        const columns = (copy.prepare(`PRAGMA table_info("${table}")`).all() as any[]).map(c => c.name)
        const keys = columns.includes('id') ? ['id'] : ['storyboard_id', table === 'storyboard_props' ? 'prop_id' : 'character_id']
        snapshots.set(table, copy.prepare(`SELECT ${keys.map(key => `"${key}"`).join(',')} FROM "${table}" ORDER BY ${keys.map(key => `"${key}"`).join(',')}`).all())
      }
      migrateTenants(copy); migrateTenants(copy)
      for (const table of TENANT_TABLES) {
        const columns = (copy.prepare(`PRAGMA table_info("${table}")`).all() as any[]).map(c => c.name)
        const keys = columns.includes('id') ? ['id'] : ['storyboard_id', table === 'storyboard_props' ? 'prop_id' : 'character_id']
        assert.deepEqual(copy.prepare(`SELECT ${keys.map(key => `"${key}"`).join(',')} FROM "${table}" ORDER BY ${keys.map(key => `"${key}"`).join(',')}`).all(), snapshots.get(table))
        assert.equal((copy.prepare(`SELECT COUNT(*) n FROM "${table}" WHERE tenant_id IS NULL OR tenant_id<>?`).get(HISTORY_TENANT) as any).n, 0)
      }
      assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok')
      console.log('历史库测试副本迁移通过：15 张业务及关联表行数、主键保留，历史归属完整，重复迁移及完整性检查通过；源库未迁移。')
    } finally { copy.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
main().catch(() => { console.error('测试副本验证失败；未输出数据内容，请核对第一阶段迁移和业务表结构。'); process.exitCode = 1 })
