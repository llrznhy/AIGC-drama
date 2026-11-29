import Database from 'better-sqlite3'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Pool, type PoolClient } from 'pg'

export type SqlValue = string | number | bigint | null | Buffer
export type SqlRow = Record<string, unknown>
export interface WriteResult { changes: number; lastInsertRowid?: number | bigint }
export interface Connection {
  readonly driver: 'sqlite' | 'postgres'
  inTransaction(): boolean
  all<R extends object = SqlRow>(text: string, params?: readonly SqlValue[]): Promise<R[]>
  get<R extends object = SqlRow>(text: string, params?: readonly SqlValue[]): Promise<R | undefined>
  run(text: string, params?: readonly SqlValue[]): Promise<WriteResult>
  exec(text: string): Promise<void>
  transaction<T>(work: (tx: Connection) => Promise<T>): Promise<T>
  lock(resource: string): Promise<void>
  close(): Promise<void>
}

export function postgresParameters(text: string) {
  let quoted = '', result = '', index = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      result += c
      if (c === quoted) { if (text[i + 1] === quoted) result += text[++i]; else quoted = '' }
    } else if (c === "'" || c === '"') { quoted = c; result += c }
    else result += c === '?' ? `$${++index}` : c
  }
  return result
}
export function sqliteConnection(sqlite: Database.Database): Connection {
  const inside = new AsyncLocalStorage<boolean>()
  const transaction = new AsyncLocalStorage<boolean>()
  let tail: Promise<void> = Promise.resolve()
  async function exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (inside.getStore()) return work()
    const previous = tail
    let release!: () => void
    tail = new Promise<void>(resolve => { release = resolve })
    await previous
    try { return await inside.run(true, work) } finally { release() }
  }
  const connection: Connection = {
    driver: 'sqlite',
    inTransaction: () => Boolean(transaction.getStore()),
    all: <R extends object>(text: string, params: readonly SqlValue[] = []) => exclusive(async () => sqlite.prepare(text).all(...params) as R[]),
    get: async <R extends object>(text: string, params: readonly SqlValue[] = []) => (await connection.all<R>(text, params))[0],
    run: (text, params = []) => exclusive(async () => { const result = sqlite.prepare(text).run(...params); return { changes: result.changes, lastInsertRowid: result.lastInsertRowid } }),
    exec: text => exclusive(async () => { sqlite.exec(text) }),
    transaction: work => exclusive(async () => {
      if (transaction.getStore()) throw new Error('暂不支持嵌套事务')
      sqlite.exec('BEGIN IMMEDIATE')
      try { const value = await transaction.run(true, () => work(connection)); sqlite.exec('COMMIT'); return value }
      catch (error) { sqlite.exec('ROLLBACK'); throw error }
    }),
    lock: async () => { if (!inside.getStore()) throw new Error('锁必须在事务中获取') },
    close: () => exclusive(async () => { sqlite.close() }),
  }
  return connection
}
const wrappers = new WeakMap<Database.Database, Connection>()
export function asConnection(input: Connection | Database.Database): Connection {
  if ('driver' in input) return input
  let connection = wrappers.get(input)
  if (!connection) { connection = sqliteConnection(input); wrappers.set(input, connection) }
  return connection
}
export async function postgresConnection(url: string): Promise<Connection> {
  if (!/^postgres(?:ql)?:\/\//.test(url)) throw new Error('POSTGRES_URL 格式无效')
  const pool = new Pool({ connectionString: url, max: 8, connectionTimeoutMillis: 15000, application_name: 'huobao-drama', enableChannelBinding: true })
  pool.on('error', () => { console.error('PostgreSQL 空闲连接错误') })
  const active = new AsyncLocalStorage<PoolClient>()
  const connection: Connection = {
    driver: 'postgres',
    inTransaction: () => Boolean(active.getStore()),
    all: async <R extends object>(text: string, params: readonly SqlValue[] = []) => {
      const result = await (active.getStore() || pool).query(postgresParameters(text), [...params])
      for (const field of result.fields) if (field.dataTypeID === 20) for (const row of result.rows) {
        if (row[field.name] === null) continue
        const number = Number(row[field.name])
        if (!Number.isSafeInteger(number)) throw new Error('数据库整数超出 JavaScript 安全范围')
        row[field.name] = number
      }
      return result.rows as R[]
    },
    get: async <R extends object>(text: string, params: readonly SqlValue[] = []) => (await connection.all<R>(text, params))[0],
    run: async (text, params = []) => { const result = await (active.getStore() || pool).query(postgresParameters(text), [...params]); return { changes: result.rowCount || 0 } },
    exec: async text => { await (active.getStore() || pool).query(text) },
    transaction: async work => {
      if (active.getStore()) throw new Error('暂不支持嵌套事务')
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        return await active.run(client, async () => {
          try { const value = await work(connection); await client.query('COMMIT'); return value }
          catch (error) { await client.query('ROLLBACK'); throw error }
        })
      } finally { client.release() }
    },
    lock: async resource => { if (!active.getStore()) throw new Error('锁必须在事务中获取'); await connection.all('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', [resource]) },
    close: () => pool.end(),
  }
  try { await connection.get('SELECT 1') } catch { await pool.end(); throw new Error('PostgreSQL 连接失败，请检查 POSTGRES_URL、TLS 和网络；未回退 SQLite') }
  return connection
}
