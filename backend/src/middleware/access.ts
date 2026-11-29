import type { Hono } from 'hono'
import type { Database } from 'better-sqlite3'
import { bodyLimit } from 'hono/body-limit'
import { authRoutes, adminOnly, csrf } from '../routes/auth.js'

export function installAccess(app: Hono, db: Database) {
  app.use('/api/v1/auth/*', bodyLimit({ maxSize: 4096 }))
  app.use('/api/*', csrf)
  app.route('/api/v1/auth', authRoutes(db))
  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/v1/health' && c.req.method === 'GET') return next()
    return adminOnly(db)(c, next)
  })
  app.use('/static/*', adminOnly(db))
}
