// 防止第三方错误文本意外回显已保存或本次提交的模型密钥。
const secrets = new Set<string>()
export function rememberSecret(value: unknown) {
  if (typeof value === 'string' && value) { secrets.add(value); secrets.add(encodeURIComponent(value)) }
}
export function redactSecrets(value: unknown): any {
  if (typeof value === 'string') {
    let safe = value
    for (const secret of secrets) safe = safe.split(secret).join('[已隐藏]')
    return safe.replace(/((?:api[_-]?key|password|authorization|cookie|session[_-]?token|access[_-]?token)["'\s]*[:=]["'\s]*)([^\s,;"'}]+)/gi, '$1[已隐藏]')
  }
  if (value instanceof Error) return redactSecrets(value.message)
  if (Array.isArray(value)) return value.map(redactSecrets)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key,
      /^(?:password(?:_hash)?|cookie|authorization|.*token.*|api_?key)$/i.test(key) ? '[已隐藏]' : redactSecrets(item)]))
  return value
}
export function protectConsole() {
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    const original = console[method].bind(console)
    console[method] = (...args: unknown[]) => original(...args.map(redactSecrets))
  }
}
