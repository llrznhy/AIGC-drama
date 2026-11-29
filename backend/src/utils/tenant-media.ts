import path from 'node:path'
import fs from 'node:fs'
import { HTTPException } from 'hono/http-exception'
import { currentTenant } from '../services/tenant-context.js'
import { HISTORY_TENANT } from '../db/tenant-migrations.js'
import { STORAGE_ROOT } from './paths.js'

/** 只把本站 URL 视为本地素材，外部 CDN 的 /static/ 路径仍按原远程协议处理。 */
export function localMediaReference(input: string): string | null {
  if (/^\/?static\//.test(input)) return input.replace(/^\//, '')
  if (!/^https?:\/\//.test(input)) return null
  const url = new URL(input)
  let publicOrigin = ''
  try { publicOrigin = new URL(process.env.PUBLIC_BASE_URL || '').origin } catch { /* 本地模式无需公网地址 */ }
  if ((['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.origin === publicOrigin) && url.pathname.startsWith('/static/')) return url.pathname.slice(1)
  return null
}

export function mediaPath(input: string) {
  let value: string
  try { value = decodeURIComponent(input.split('?')[0]).replace(/^\//, '') } catch { throw new HTTPException(403) }
  if (!value.startsWith('static/') || /[%\\\x00-\x1f<>:"|?*]/.test(value) || value.split('/').some(p => p === '..' || p === '.' || p === '' || /[ .]$/.test(p))) throw new HTTPException(403, { message: '无效媒体路径' })
  return value
}
export function assertMediaOwner(input: string, tenant = currentTenant()) {
  const value = mediaPath(input), pieces = value.split('/')
  const owner = pieces[1] === 'tenants' ? pieces[2] : HISTORY_TENANT
  if (!owner || owner !== tenant) throw new HTTPException(403, { message: '无权访问其他公司的媒体' })
  return value
}
export function tenantSubdir(subdir: string) {
  if (!/^[\w/-]+$/.test(subdir) || subdir.split('/').includes('..')) throw new HTTPException(403)
  return `tenants/${currentTenant()}/${subdir}`
}
export function absoluteMediaPath(input: string) {
  const value = assertMediaOwner(input.startsWith('static/') || input.startsWith('/static/') ? input : `static/${input}`)
  const root = path.resolve(STORAGE_ROOT), absolute = path.resolve(root, value.slice(7))
  if (!absolute.startsWith(root + path.sep)) throw new HTTPException(403)
  let ancestor = absolute
  while (!fs.existsSync(ancestor) && ancestor !== path.dirname(ancestor)) ancestor = path.dirname(ancestor)
  if (fs.existsSync(root)) {
    const realRoot = fs.realpathSync(root), realAncestor = fs.realpathSync(ancestor)
    if (realAncestor !== realRoot && !realAncestor.startsWith(realRoot + path.sep)) throw new HTTPException(403)
    const expected = path.join(realRoot, path.relative(root, ancestor))
    const normalized = (p: string) => process.platform === 'win32' ? p.toLowerCase() : p
    if (normalized(realAncestor) !== normalized(expected)) throw new HTTPException(403, { message: '不允许通过目录链接访问媒体' })
  }
  return absolute
}
