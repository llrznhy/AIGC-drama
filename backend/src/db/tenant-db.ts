import { and, eq, getTableName } from 'drizzle-orm'
import { currentTenant } from '../services/tenant-context.js'

/** 唯一业务数据库入口：所有查询链自动附加租户条件；禁止原始 SQL 和关系查询绕过。 */
export function tenantDatabase<T extends object>(database: T): T {
  const condition = (table: any) => {
    if (table.tenantId) return eq(table.tenantId, currentTenant())
    if (!['app_settings','style_presets','ai_service_providers'].includes(getTableName(table))) throw new Error('此表不能通过业务数据库访问')
    return undefined
  }
  function query(builder: any, scope?: any, boundTenant = scope ? currentTenant() : undefined): any {
    return new Proxy(builder, {
      get(target, key) {
        if (key === 'prepare') throw new Error('业务查询不能脱离租户上下文预编译')
        if (key === 'where') return (filter: any) => query(target.where(and(scope, filter)), scope, boundTenant)
        if (['innerJoin','leftJoin','rightJoin','fullJoin'].includes(String(key))) return (table: any, on: any) => query(target[key](table, and(condition(table), on)), scope, boundTenant)
        const value = Reflect.get(target, key)
        if (typeof value !== 'function') return value
        return (...args: any[]) => {
          if (boundTenant && currentTenant() !== boundTenant) throw new Error('不能在其他公司上下文中执行已创建的查询')
          const result = value.apply(target, args)
          return result && typeof result === 'object' && typeof result.then === 'function' && !['then','catch','finally','execute'].includes(String(key))
            ? query(result, scope, boundTenant) : result
        }
      },
    })
  }
  return new Proxy(database, {
    get(target: any, key) {
      if (['run','all','get','values','execute','query','$client','selectDistinct'].includes(String(key))) throw new Error('业务数据库禁止未经租户约束的入口')
      if (key === 'transaction') return (fn: any) => target.transaction((tx: any) => fn(tenantDatabase(tx)))
      if (key === 'select') return (...args: any[]) => {
        const builder = target.select(...args)
        return new Proxy(builder, { get(b, k) {
          if (k === 'from') return (table: any) => {
            const scope = condition(table)
            const selected = b.from(table)
            return query(scope ? selected.where(scope) : selected, scope)
          }
          const value = Reflect.get(b, k)
          return typeof value === 'function' ? value.bind(b) : value
        } })
      }
      if (key === 'insert') return (table: any) => {
        const builder = target.insert(table)
        return new Proxy(builder, { get(b, k) {
          if (k === 'values') return (input: any) => {
            const rows = (Array.isArray(input) ? input : [input]).map(row => {
              if ('tenantId' in row || 'tenant_id' in row) throw new Error('不能指定资源租户')
              return table.tenantId ? { ...row, tenantId: currentTenant() } : row
            })
            return query(b.values(Array.isArray(input) ? rows : rows[0]), condition(table))
          }
          const value = Reflect.get(b, k)
          return typeof value === 'function' ? value.bind(b) : value
        } })
      }
      if (key === 'update') return (table: any) => ({ set: (values: any) => {
        if ('tenantId' in values || 'tenant_id' in values) throw new Error('不能修改资源租户')
        const scope = condition(table), builder = target.update(table).set(values)
        return query(scope ? builder.where(scope) : builder, scope)
      } })
      if (key === 'delete') return (table: any) => {
        const scope = condition(table), builder = target.delete(table)
        return query(scope ? builder.where(scope) : builder, scope)
      }
      const value = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
