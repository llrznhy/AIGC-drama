import 'dotenv/config'
import { publicOrigin } from './services/public-origin.js'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import path from 'path'
import { fileURLToPath } from 'url'

import dramas from './routes/dramas.js'
import episodes from './routes/episodes.js'
import storyboards from './routes/storyboards.js'
import scenes from './routes/scenes.js'
import characters from './routes/characters.js'
import tasks from './routes/tasks.js'
import upload from './routes/upload.js'
import aiConfigs, { aiProviders } from './routes/aiConfigs.js'
import stylePresets from './routes/stylePresets.js'
import prompts from './routes/prompts.js'
import agent from './routes/agent.js'
import merge from './routes/merge.js'
import skills from './routes/skills.js'
import props from './routes/props.js'
import settings from './routes/settings.js'
import storage from './routes/storage.js'
import serverUpdate from './routes/serverUpdate.js'
import { requestLogger, errorHandler } from './middleware/logger.js'
import { resumeInterruptedTasks } from './services/generation.js'
import { STORAGE_ROOT } from './utils/paths.js'
import { database } from './db/index.js'
import { installAccess } from './middleware/access.js'
import { protectConsole, rememberSecret, redactSecrets } from './utils/secrets.js'
import { tenantContext } from './services/tenant-context.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')

const app = new Hono()
app.onError((error, c) => {
  const status = 'status' in error && typeof error.status === 'number' ? error.status :
    'code' in error && String(error.code).startsWith('SQLITE_CONSTRAINT') ? 400 : 500
  return c.json({ code: status, message: status === 500 ? '服务器内部错误' : status === 400 ? '数据关联无效或输入冲突' : error.message }, status as any)
})
for (const row of await database.all('SELECT api_key,tenant_id FROM ai_service_configs', [])as { api_key: string; tenant_id: string }[]) rememberSecret(row.api_key, row.tenant_id)
protectConsole()
app.use('/api/*', async (c, next) => {
  await next()
  if (c.res.headers.get('Content-Type')?.includes('application/json')) {
    const body = await c.res.clone().json()
    c.res = new Response(JSON.stringify(redactSecrets(body, (c as any).get('businessTenant') || '')), { status: c.res.status, headers: c.res.headers })
    c.res.headers.delete('Content-Length')
  }
})

// Middleware
app.use('*', cors({
  origin: publicOrigin() ? [publicOrigin()!] : ['http://localhost:3013', 'http://localhost:5679'],
  credentials: true,
}))
app.use('*', requestLogger)
app.use('*', errorHandler)
// 公开接口仅有 health、auth/register、auth/login、auth/logout；auth/me 自行校验。
installAccess(app, database)

// Health check（version 供部署巡检/更新检查核对当前运行版本）
app.get('/api/v1/health', (c) => c.json({
  status: 'ok',
  version: process.env.HUOBAO_VERSION || undefined,
  timestamp: new Date().toISOString(),
}))

// API routes
const api = new Hono()
api.route('/dramas', dramas)
api.route('/episodes', episodes)
api.route('/storyboards', storyboards)
api.route('/scenes', scenes)
api.route('/characters', characters)
api.route('/tasks', tasks)
api.route('/upload', upload)
api.route('/ai-configs', aiConfigs)
api.route('/ai-providers', aiProviders)
api.route('/style-presets', stylePresets)
api.route('/prompts', prompts)
api.route('/agent', agent)
api.route('/merge', merge)
api.route('/skills', skills)
api.route('/props', props)
api.route('/storage', storage)
api.route('/settings', settings)
api.route('/server-update', serverUpdate)

app.route('/api/v1', api)
// API 和缺失媒体不能落入 SPA 的 index.html 回退。
app.all('/api/*', c => c.json({ code: 404, message: '接口不存在' }, 404))

// Serve static files (storage)
// 生成的图片/视频按 uuid 命名、内容不变，标记为 immutable 让浏览器长缓存
app.use('/static/*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'private, no-store')
})
app.use('/static/*', serveStatic({ root: STORAGE_ROOT, rewriteRequestPath: value => value.replace(/^\/static/, '') }))
app.all('/static/*', c => c.notFound())

// Serve frontend (production build) — 桌面版由主进程注入 FRONTEND_DIST（resources/frontend）
const distPath = process.env.FRONTEND_DIST || path.join(projectRoot, 'frontend', 'dist')
app.use('*', serveStatic({ root: distPath }))
app.get('*', serveStatic({ root: distPath, path: 'index.html' }))

const port = Number(process.env.PORT || 5679)
console.log(`🚀 Huobao Drama TS server on http://localhost:${port}`)

if (process.env.HUOBAO_SKIP_TASK_RECOVERY !== '1') {
  for (const company of await database.all("SELECT id FROM tenants WHERE kind='company'", [])as { id: string }[]) {
    await tenantContext.run({ tenantId: company.id }, () => resumeInterruptedTasks())
  }
}

serve({ fetch: app.fetch, port, hostname: process.env.HOST || '0.0.0.0' })
