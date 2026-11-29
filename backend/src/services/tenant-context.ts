import { AsyncLocalStorage } from 'node:async_hooks'
import { HTTPException } from 'hono/http-exception'

export interface TenantContext { tenantId: string; userId?: string; validate?: () => boolean }
export const tenantContext = new AsyncLocalStorage<TenantContext>()
export function currentTenant() {
  const ctx = tenantContext.getStore()
  if (!ctx || (ctx.validate && !ctx.validate())) throw new HTTPException(403, { message: '公司成员权限已失效或未选择公司' })
  return ctx.tenantId
}
/** 已接受的公司任务独立于发起人的浏览器会话存活，始终保留原公司。 */
export function companyJob<T>(job: () => T): T {
  return tenantContext.run({ tenantId: currentTenant() }, job)
}
