import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { applicationTables, requirePostgresMigration } from './postgres-migrations.js'
import { requireTenantMigration, TENANT_TABLES, tenantReferences } from './tenant-migrations.js'
import type { Connection, SqlRow, SqlValue } from './connection.js'

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
const tables = applicationTables.map(table => {
  const config = getTableConfig(table)
  return { name: config.name, columns: config.columns.map(c => c.name), keys: [...config.columns.filter(c => c.primary).map(c => c.name), ...config.primaryKeys.flatMap(k => k.columns.map(c => c.name))] }
}).concat([{ name: 'tenant_security', columns: ['name', 'value'], keys: ['name'] }])
export interface ImportReport { table: string; source: number; target: number; primaryKeysMatch: boolean; contentsMatch: boolean; companies: { tenant: string; source: number; target: number }[] }
function digest(rows: SqlRow[], columns: string[]) {
  return createHash('sha256').update(JSON.stringify(rows.map(row => columns.map(c => row[c])))).digest('hex')
}
function sourceRow(input: unknown): SqlRow {
  if (!input || typeof input !== 'object') throw new Error('源库行格式错误')
  return Object.fromEntries(Object.entries(input).map(([key,value]) => {
    if (typeof value !== 'bigint') return [key,value]
    const number = Number(value)
    if (!Number.isSafeInteger(number)) throw new Error('源库整数超出应用安全范围，拒绝有损导入')
    return [key,number]
  }))
}
async function validate(source: Database.Database, target: Connection): Promise<ImportReport[]> {
  const report: ImportReport[] = []
  for (const table of tables) {
    const columns = table.columns.map(quote).join(','), order = table.keys.map(quote).join(',')
    const query = `SELECT ${columns} FROM ${quote(table.name)} ORDER BY ${order}`
    const src = source.prepare(query).safeIntegers(true).all().map(sourceRow), dst = await target.all(query)
    const primaryKeysMatch = digest(src, table.keys) === digest(dst, table.keys)
    const contentsMatch = digest(src, table.columns) === digest(dst, table.columns)
    const companies: ImportReport['companies'] = []
    if (table.columns.includes('tenant_id')) {
      const tenants = new Set([...src, ...dst].map(row => String(row.tenant_id)))
      for (const tenant of tenants) companies.push({ tenant, source: src.filter(row => row.tenant_id === tenant).length, target: dst.filter(row => row.tenant_id === tenant).length })
    }
    report.push({ table: table.name, source: src.length, target: dst.length, primaryKeysMatch, contentsMatch, companies })
    if (!primaryKeysMatch || !contentsMatch || src.length !== dst.length) throw new Error(`数据校验失败：${table.name}（未输出字段内容）`)
  }
  // 强制执行所有延迟外键，包含身份表和业务复合归属约束。
  await target.exec('SET CONSTRAINTS ALL IMMEDIATE')
  for (const table of TENANT_TABLES) for (const [column,parent] of Object.entries(tenantReferences[table] || {})) {
    const row = await target.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${quote(table)} c LEFT JOIN ${quote(parent)} p ON c.tenant_id=p.tenant_id AND c.${quote(column)}=p.id WHERE c.${quote(column)} IS NOT NULL AND p.id IS NULL`)
    if (row?.n) throw new Error(`关联校验失败：${table}.${column}`)
  }
  return report
}
/** 只接受显式路径的只读 SQLite 源。目标必须完成结构迁移且所有应用表为空。 */
export async function importSqlite(sourcePath: string, target: Connection, verifyOnly = false) {
  if (target.driver !== 'postgres') throw new Error('目标必须为 PostgreSQL')
  await requirePostgresMigration(target)
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true })
  try {
    source.pragma('query_only = ON'); source.exec('BEGIN')
    requireTenantMigration(source)
    const known = new Set([...tables.map(t => t.name), 'auth_migrations', 'sqlite_sequence'])
    const actual = source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]
    for (const { name } of actual) if (!known.has(name) && (source.prepare(`SELECT COUNT(*) AS n FROM ${quote(name)}`).get() as {n:number}).n) throw new Error(`源库存在尚未映射的非空表：${name}；已拒绝遗漏导入`)
    for (const table of tables) {
      const columns = source.prepare(`PRAGMA table_info(${quote(table.name)})`).all() as {name:string}[]
      for (const c of columns) if (!table.columns.includes(c.name)) throw new Error(`源库存在未映射字段：${table.name}.${c.name}`)
    }
    return await target.transaction(async tx => {
      await tx.lock('sqlite-import')
      const expected = new Set([...tables.map(table => table.name), 'postgres_migrations', 'auth_migrations'])
      const targetTables = await tx.all<{table_schema:string;table_name:string}>("SELECT table_schema,table_name FROM information_schema.tables WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema')")
      if (targetTables.some(table => table.table_schema !== 'public' || !expected.has(table.table_name))) throw new Error('目标存在其他应用表，拒绝导入；请使用专用新空数据库')
      if (verifyOnly) {
        for (const table of tables) await tx.exec(`LOCK TABLE ${quote(table.name)} IN SHARE MODE`)
        return validate(source, tx)
      }
      for (const table of tables) {
        await tx.exec(`LOCK TABLE ${quote(table.name)} IN ACCESS EXCLUSIVE MODE`)
        const row = await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${quote(table.name)}`)
        if (row?.n) throw new Error('目标应用表非空，已拒绝覆盖或重复导入')
      }
      for (const table of [...tables].sort((a,b) => ['tenants','users'].indexOf(b.name) - ['tenants','users'].indexOf(a.name))) {
        const select = source.prepare(`SELECT ${table.columns.map(quote).join(',')} FROM ${quote(table.name)}`)
        for (const raw of select.safeIntegers(true).iterate()) {
          const row = sourceRow(raw) as Record<string, SqlValue>
          await tx.run(`INSERT INTO ${quote(table.name)} (${table.columns.map(quote).join(',')}) VALUES(${table.columns.map(() => '?').join(',')})`, table.columns.map(c => row[c]))
        }
      }
      const report = await validate(source, tx)
      // 使用 ALTER SEQUENCE RESTART（可事务回滚），不使用无法回滚的 setval。
      for (const table of applicationTables) {
        const config = getTableConfig(table)
        if (!config.columns.some(c => c.name === 'id' && c.primary && c.dataType === 'number')) continue
        const maximum = await tx.get<{ n: number }>(`SELECT COALESCE(MAX(id),0) AS n FROM ${quote(config.name)}`)
        await tx.exec(`ALTER TABLE ${quote(config.name)} ALTER COLUMN id RESTART WITH ${(maximum?.n || 0) + 1}`)
      }
      // 目标迁移版本由目标机制管理；绝不复制源库版本表。
      for (const version of [1,2]) await tx.run('INSERT INTO auth_migrations VALUES(?,?) ON CONFLICT DO NOTHING',[version,new Date().toISOString()])
      return report
    })
  } finally { source.close() }
}
