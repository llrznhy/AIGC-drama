import { isIP } from 'node:net'
import type { Context } from 'hono'

/** 公网来源来自部署配置，不根据客户端可伪造的 Forwarded/Proto 头推导。 */
export function publicOrigin(): string | undefined {
  const value = process.env.PUBLIC_ORIGIN
  if (!value) return undefined
  const url = new URL(value)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('PUBLIC_ORIGIN 必须是无路径和凭据的 HTTP(S) 来源')
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new Error('生产环境 PUBLIC_ORIGIN 必须使用 HTTPS')
  return url.origin
}

export function csrfOriginAllowed(c: Context): boolean {
  const configured = publicOrigin(), request = new URL(c.req.url), origin = c.req.header('origin')
  if (!origin || c.req.header('sec-fetch-site') === 'cross-site') return false
  if (configured) return origin === configured && request.host === new URL(configured).host
  return [request.origin, 'http://localhost:3013', 'http://localhost:5679'].includes(origin)
}

export function secureSessionCookie(c: Context) {
  return new URL(publicOrigin() || c.req.url).protocol === 'https:'
}

export function loginClientAddress(c: Context, remote: string) {
  // 只能用于 app 无发布端口、Caddy 覆盖此头的受控部署；默认不信任代理头。
  const forwarded = c.req.header('x-huobao-client-ip')
  return process.env.TRUST_PROXY === '1' && publicOrigin() && forwarded && isIP(forwarded) ? forwarded : remote
}
