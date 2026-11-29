import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { asConnection, type Connection } from '../db/connection.js';
import { assertMediaOwner, mediaPath } from '../utils/tenant-media.js'
import { currentTenant } from './tenant-context.js'

async function signature(dbSource: Connection | Database, resource: string, tenant: string, expiry: string) {
  const db = asConnection(dbSource);
    const row = await db.get("SELECT value FROM tenant_security WHERE name='media-signing-key'", [])as { value: string }
  return createHmac('sha256', row.value).update(JSON.stringify([resource, tenant, expiry])).digest('hex')
}
export async function signedMediaUrl(dbSource: Connection | Database, input: string, base: string, seconds = 1800) {
  const db = asConnection(dbSource);
    const resource = assertMediaOwner(input), tenant = currentTenant()
  const expiry = String(Math.floor(Date.now() / 1000) + Math.min(Math.max(seconds, 1), 3600))
  const url = new URL('/' + resource, base)
  url.searchParams.set('mt', tenant); url.searchParams.set('me', expiry)
  url.searchParams.set('ms', await signature(db, resource, tenant, expiry))
  return url.toString()
}
export async function verifyMediaSignature(dbSource: Connection | Database, url: URL): Promise<string | null > {
  const db = asConnection(dbSource);
    const tenant = url.searchParams.get('mt'), expiry = url.searchParams.get('me'), actual = url.searchParams.get('ms')
  if (!tenant || !expiry || !actual || !/^\d+$/.test(expiry) || !/^[a-f0-9]{64}$/.test(actual)) return null
  const seconds = Number(expiry) - Math.floor(Date.now() / 1000)
  if (seconds <= 0 || seconds > 3600) return null
  try {
    const resource = mediaPath(url.pathname)
    assertMediaOwner(resource, tenant)
    if (!await db.get("SELECT 1 FROM tenants WHERE id=? AND kind='company'", [tenant])) return null
    const expected = await signature(db, resource, tenant, expiry)
    return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex')) ? tenant : null
  } catch { return null }
}
