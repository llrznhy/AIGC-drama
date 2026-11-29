import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { assertMediaOwner, mediaPath } from '../utils/tenant-media.js'
import { currentTenant } from './tenant-context.js'

function signature(db: Database, resource: string, tenant: string, expiry: string) {
  const row = db.prepare("SELECT value FROM tenant_security WHERE name='media-signing-key'").get() as { value: string }
  return createHmac('sha256', row.value).update(JSON.stringify([resource, tenant, expiry])).digest('hex')
}
export function signedMediaUrl(db: Database, input: string, base: string, seconds = 1800) {
  const resource = assertMediaOwner(input), tenant = currentTenant()
  const expiry = String(Math.floor(Date.now() / 1000) + Math.min(Math.max(seconds, 1), 3600))
  const url = new URL('/' + resource, base)
  url.searchParams.set('mt', tenant); url.searchParams.set('me', expiry)
  url.searchParams.set('ms', signature(db, resource, tenant, expiry))
  return url.toString()
}
export function verifyMediaSignature(db: Database, url: URL): string | null {
  const tenant = url.searchParams.get('mt'), expiry = url.searchParams.get('me'), actual = url.searchParams.get('ms')
  if (!tenant || !expiry || !actual || !/^\d+$/.test(expiry) || !/^[a-f0-9]{64}$/.test(actual)) return null
  const seconds = Number(expiry) - Math.floor(Date.now() / 1000)
  if (seconds <= 0 || seconds > 3600) return null
  try {
    const resource = mediaPath(url.pathname)
    assertMediaOwner(resource, tenant)
    if (!db.prepare("SELECT 1 FROM tenants WHERE id=? AND kind='company'").get(tenant)) return null
    const expected = signature(db, resource, tenant, expiry)
    return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex')) ? tenant : null
  } catch { return null }
}
