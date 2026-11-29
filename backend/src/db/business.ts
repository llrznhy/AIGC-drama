import { and, eq, getTableColumns, getTableName, sql, type Column, type GetColumnData, type SQL, type SQLWrapper, type Table } from 'drizzle-orm'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { PgDialect } from 'drizzle-orm/pg-core'
import { HTTPException } from 'hono/http-exception'
import type { Connection, SqlValue, SqlRow, WriteResult } from './connection.js'
import { currentTenant, tenantContext } from '../services/tenant-context.js'

type Fields = Record<string, Column>
type Projection<F extends Fields> = { [K in keyof F]: GetColumnData<F[K]> }
type Row<T extends Table> = T['$inferSelect']
const globals = new Set(['app_settings','style_presets','ai_service_providers'])
function guard(table: Table): SQL | undefined {
  const column = getTableColumns(table).tenantId
  if (column) return eq(column, currentTenant())
  if (!globals.has(getTableName(table))) throw new Error('此表不能通过业务数据库访问')
}
function value(input: unknown): SqlValue {
  if (input === undefined || input === null) return null
  if (typeof input === 'boolean') return input ? 1 : 0
  if (typeof input === 'string' || typeof input === 'number' || typeof input === 'bigint' || Buffer.isBuffer(input)) return input
  throw new Error('不支持的数据库参数类型')
}
export class BusinessDatabase {
  constructor(readonly connection: Connection) {}
  async execute(statement: SQL, tenant?: string) {
    if (tenant) {
      if (currentTenant() !== tenant) throw new Error('不能跨公司执行查询')
      const validate = tenantContext.getStore()?.validate
      if (validate && !await validate()) throw new HTTPException(403, { message: '公司成员权限已失效' })
    }
    const dialect = this.connection.driver === 'sqlite' ? new SQLiteSyncDialect() : new PgDialect()
    const query = dialect.sqlToQuery(statement)
    return { text: query.sql, params: query.params.map(value) }
  }
  select(): SelectStart<undefined>
  select<F extends Fields>(fields: F): SelectStart<F>
  select<F extends Fields>(fields?: F) { return new SelectStart(this, fields) }
  insert<T extends Table>(table: T) { guard(table); return { values: (rows: T['$inferInsert'] | T['$inferInsert'][]) => new Mutation<T, undefined>(this, table, 'insert', rows) } }
  update<T extends Table>(table: T) { guard(table); return { set: (row: Partial<T['$inferInsert']>) => new Mutation<T, undefined>(this, table, 'update', row) } }
  delete<T extends Table>(table: T) { guard(table); return new Mutation<T, undefined>(this, table, 'delete') }
  transaction<T>(work: (tx: BusinessDatabase) => Promise<T>) { return this.connection.transaction(tx => work(new BusinessDatabase(tx))) }
  lock(resource: string) { return this.connection.lock(resource) }
}
class SelectStart<F extends Fields | undefined> {
  constructor(private db: BusinessDatabase, private fields: F) {}
  from<T extends Table>(table: T): SelectQuery<F extends Fields ? Projection<F> : Row<T>> {
    return new SelectQuery(this.db, table, this.fields || getTableColumns(table))
  }
}
class SelectQuery<R extends object> implements PromiseLike<R[]> {
  private scope?: SQL
  private tenant?: string
  private filter?: SQL
  private joins: SQL[] = []
  private ordering: SQLWrapper[] = []
  private maximum?: number
  constructor(private db: BusinessDatabase, private table: Table, private fields: Fields) {
    this.scope = guard(table); if (this.scope) this.tenant = currentTenant()
  }
  where(filter?: SQL) { this.filter = filter; return this }
  orderBy(...columns: SQLWrapper[]) { this.ordering = columns; return this }
  limit(count: number) { if (!Number.isSafeInteger(count) || count < 0) throw new Error('无效分页'); this.maximum = count; return this }
  innerJoin(table: Table, on?: SQL) { return this.join('inner', table, on) }
  leftJoin(table: Table, on?: SQL) { return this.join('left', table, on) }
  private join(kind: 'inner' | 'left', table: Table, on?: SQL) {
    const scope = guard(table); if (scope) this.tenant ||= currentTenant()
    this.joins.push(sql`${sql.raw(kind)} join ${table} on ${and(scope, on)}`); return this
  }
  async all(): Promise<R[]> {
    const entries = Object.entries(this.fields)
    const statement = sql`select ${sql.join(entries.map(([key,column]) => sql`${column} as ${sql.identifier(key)}`), sql`, `)} from ${this.table}`
    for (const join of this.joins) statement.append(sql` ${join}`)
    const filter = and(this.scope, this.filter)
    if (filter) statement.append(sql` where ${filter}`)
    if (this.ordering.length) statement.append(sql` order by ${sql.join(this.ordering, sql`, `)}`)
    if (this.maximum !== undefined) statement.append(sql` limit ${this.maximum}`)
    const query = await this.db.execute(statement, this.tenant)
    const rows = await this.db.connection.all(query.text, query.params)
    return rows.map(row => Object.fromEntries(entries.map(([key,column]) => [key, row[key] === null ? null : column.mapFromDriverValue(row[key])])) as R)
  }
  async get() { return (await this.all())[0] }
  then<TResult1 = R[], TResult2 = never>(fulfilled?: ((value: R[]) => TResult1 | PromiseLike<TResult1>) | null, rejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2> { return this.all().then(fulfilled, rejected) }
}
class Mutation<T extends Table, F extends Fields | undefined> implements PromiseLike<F extends Fields ? Projection<F>[] : WriteResult> {
  private scope?: SQL
  private filter?: SQL
  private tenant?: string
  private fields?: F
  private conflict?: { target: Column; set: Partial<T['$inferInsert']> }
  constructor(private db: BusinessDatabase, private table: T, private operation: 'insert' | 'update' | 'delete', private input?: T['$inferInsert'] | T['$inferInsert'][] | Partial<T['$inferInsert']>) {
    this.scope = guard(table); if (this.scope) this.tenant = currentTenant()
  }
  where(filter?: SQL) { this.filter = filter; return this }
  returning<P extends Fields>(fields: P): Mutation<T, P> {
    const returned = new Mutation<T, P>(this.db, this.table, this.operation, this.input)
    returned.filter = this.filter; returned.fields = fields; return returned
  }
  onConflictDoUpdate(conflict: { target: Column; set: Partial<T['$inferInsert']> }) { this.conflict = conflict; return this }
  private assignments(row: object) {
    const columns = getTableColumns(this.table)
    return Object.entries(row).filter(([,v]) => v !== undefined).map(([key,v]) => {
      if (key === 'tenantId' || key === 'tenant_id' || !columns[key]) throw new Error('无效的写入字段')
      return sql`${sql.identifier(columns[key].name)} = ${value(columns[key].mapToDriverValue(v))}`
    })
  }
  private async perform(): Promise<{ rows: SqlRow[]; result: WriteResult }> {
    // 任务提交和完成回写共用公司锁，保证检查“更新任务”与资产回写不可交错。
    if (this.operation === 'insert' && getTableName(this.table) === 'sys_task') {
      if (!this.db.connection.inTransaction()) return this.db.connection.transaction(async () => this.perform())
      await this.db.lock('tasks:' + this.tenant)
    }
    const columns = getTableColumns(this.table)
    const rows = Array.isArray(this.input) ? this.input : [this.input || {}]
    if (rows.length !== 1) throw new Error('批量写入请在显式事务中逐条执行')
    let statement: SQL
    if (this.operation === 'insert') {
      const row: Record<string, unknown> = { ...rows[0] }
      if ('tenantId' in row || 'tenant_id' in row) throw new Error('不能指定资源租户')
      if (this.tenant) row.tenantId = this.tenant
      const entries = Object.entries(row).filter(([,v]) => v !== undefined)
      for (const [key] of entries) if (!columns[key]) throw new Error('无效的写入字段')
      statement = sql`insert into ${this.table} (${sql.join(entries.map(([key]) => sql.identifier(columns[key].name)), sql`, `)}) values (${sql.join(entries.map(([key,v]) => sql`${value(columns[key].mapToDriverValue(v))}`), sql`, `)})`
      if (this.conflict) statement.append(sql` on conflict (${sql.identifier(this.conflict.target.name)}) do update set ${sql.join(this.assignments(this.conflict.set), sql`, `)}`)
    } else {
      statement = this.operation === 'delete' ? sql`delete from ${this.table}` : sql`update ${this.table} set ${sql.join(this.assignments(rows[0]), sql`, `)}`
      const filter = and(this.scope, this.filter)
      if (filter) statement.append(sql` where ${filter}`)
    }
    const returning = this.fields || (this.operation === 'insert' && columns.id ? { id: columns.id } : undefined)
    if (returning) statement.append(sql` returning ${sql.join(Object.entries(returning).map(([key,col]) => sql`${sql.identifier(col.name)} as ${sql.identifier(key)}`), sql`, `)}`)
    const query = await this.db.execute(statement, this.tenant)
    if (!returning) return { rows: [] as SqlRow[], result: await this.db.connection.run(query.text, query.params) }
    const rowsOut = await this.db.connection.all(query.text, query.params)
    return { rows: rowsOut, result: { changes: rowsOut.length, lastInsertRowid: rowsOut[0]?.id === undefined ? undefined : Number(rowsOut[0].id) } }
  }
  async run(): Promise<WriteResult> { return (await this.perform()).result }
  async all(): Promise<F extends Fields ? Projection<F>[] : never[]> { return (await this.perform()).rows as F extends Fields ? Projection<F>[] : never[] }
  async get() { return (await this.all())[0] }
  then<TResult1 = F extends Fields ? Projection<F>[] : WriteResult, TResult2 = never>(fulfilled?: ((value: F extends Fields ? Projection<F>[] : WriteResult) => TResult1 | PromiseLike<TResult1>) | null, rejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2> {
    const promise = this.fields ? this.all() : this.run()
    return (promise as Promise<F extends Fields ? Projection<F>[] : WriteResult>).then(fulfilled, rejected)
  }
}
