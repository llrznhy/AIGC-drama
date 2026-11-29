// 防止第三方错误文本意外回显已保存或本次提交的模型密钥。
import { tenantContext } from '../services/tenant-context.js'
const registries = new Map<string, Set<string>>()
export function rememberSecret(value: unknown, tenant = tenantContext.getStore()?.tenantId || '') {
  if (typeof value === 'string' && value) {
    const secrets = registries.get(tenant) || new Set<string>()
    secrets.add(value); secrets.add(encodeURIComponent(value)); registries.set(tenant, secrets)
  }
}
export function redactSecrets(value: unknown, tenant = tenantContext.getStore()?.tenantId || ''): any {
  if (typeof value === 'string') {
    let safe = value
    for (const secret of registries.get(tenant) || []) safe = safe.split(secret).join('[已隐藏]')
    return safe.replace(/([?&]ms=)[a-f0-9]+/gi, '$1[已隐藏]').replace(/((?:api[_-]?key|password|authorization|cookie|session[_-]?token|access[_-]?token)["'\s]*[:=]["'\s]*)([^\s,;"'}]+)/gi, '$1[已隐藏]')
  }
  if (value instanceof Error) return redactSecrets(value.message, tenant)
  if (Array.isArray(value)) return value.map(item => redactSecrets(item, tenant))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key,
      /^(?:password(?:_hash)?|cookie|authorization|.*token.*|api_?key)$/i.test(key) ? '[已隐藏]' : redactSecrets(item, tenant)]))
  return value
}
export function protectConsole() {
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    const original = console[method].bind(console)
    console[method] = (...args: unknown[]) => original(...args.map(value => redactSecrets(value)))
  }
}
