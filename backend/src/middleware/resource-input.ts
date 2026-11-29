import type { Database } from 'better-sqlite3'
import { HTTPException } from 'hono/http-exception'
import { assertMediaOwner, localMediaReference } from '../utils/tenant-media.js'

const tables: Record<string, string> = {
  drama: 'dramas', episode: 'episodes', character: 'characters', scene: 'scenes', prop: 'props', storyboard: 'storyboards',
  config: 'ai_service_configs', image_config: 'ai_service_configs', video_config: 'ai_service_configs', text_config: 'ai_service_configs',
  task: 'sys_task', image_gen: 'sys_task', video_gen: 'sys_task',
}
export function ownedId(db: Database, table: string, id: unknown, tenant: string) {
  if (id === null || id === undefined || id === '') return
  if (!Number.isSafeInteger(Number(id)) || Number(id) < 1 || !db.prepare(`SELECT 1 FROM "${table}" WHERE id=? AND tenant_id=?`).get(Number(id), tenant)) throw new HTTPException(404, { message: '资源不存在或不属于当前公司' })
}
export function validateResourceInput(db: Database, input: any, tenant: string, depth = 0): void {
  if (depth > 25) throw new HTTPException(400)
  if (!input || typeof input !== 'object') return
  for (const [key, value] of Object.entries(input)) {
    if (key === 'tenant_id' || key === 'tenantId') throw new HTTPException(400, { message: '资源租户由服务端决定' })
    const normalized = key.replace(/[A-Z]/g, m => '_' + m.toLowerCase())
    const match = normalized.match(/^(.+)_ids?$/), table = match && tables[match[1]]
    if (table) for (const id of Array.isArray(value) ? value : [value]) ownedId(db, table, id, tenant)
    const strings = Array.isArray(value) ? value.filter(v => typeof v === 'string') : typeof value === 'string' ? [value] : []
    for (const text of strings) {
      const local = localMediaReference(text)
      if (local) assertMediaOwner(local, tenant)
      else if (/path|url/i.test(key) && (/^[a-z]:[\\/]|^\\|^\.\./i.test(text))) throw new HTTPException(403, { message: '不能指定本地绝对路径' })
      if (/^[\[{]/.test(text.trim())) {
        let decoded: unknown
        try { decoded = JSON.parse(text) } catch { /* 普通文本不作 JSON 处理 */ }
        if (decoded && typeof decoded === 'object') validateResourceInput(db, decoded, tenant, depth + 1)
      }
    }
    if (typeof value === 'object') validateResourceInput(db, value, tenant, depth + 1)
  }
}
