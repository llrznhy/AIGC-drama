import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: text('id').primaryKey(), email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(), platformRole: text('platform_role').notNull().default('user'),
  status: text('status').notNull().default('active'), createdAt: text('created_at').notNull(),
})
export const tenants = sqliteTable('tenants', {
  id: text('id').primaryKey(), name: text('name').notNull(), kind: text('kind').notNull().default('legacy_personal'), createdAt: text('created_at').notNull(),
})
export const tenantMemberships = sqliteTable('tenant_memberships', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  userId: text('user_id').notNull().references(() => users.id),
  role: text('role').notNull(), createdAt: text('created_at').notNull(),
}, table => [primaryKey({ columns: [table.tenantId, table.userId] })])
export const userSessions = sqliteTable('user_sessions', {
  tokenHash: text('token_hash').primaryKey(), userId: text('user_id').notNull().references(() => users.id),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  expiresAt: integer('expires_at').notNull(), createdAt: text('created_at').notNull(),
})
