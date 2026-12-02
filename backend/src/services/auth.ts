import { randomBytes, randomUUID, createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { asConnection, type Connection } from '../db/connection.js';
import { HISTORY_TENANT } from '../db/tenant-migrations.js';
import { passwordIssue, PasswordPolicyError } from './password-policy.js';
export function accountCredentials(value: unknown) {
    if (value && typeof value === 'object' && 'password' in value && typeof value.password === 'string') {
        const issue = passwordIssue(value.password);
        if (issue) throw new PasswordPolicyError(issue);
    }
    const input = credentials(value);
    return input;
}
const scrypt = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) => {
    scryptCallback(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
});
export const SESSION_TTL = 7 * 24 * 60 * 60;
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export function credentials(value: unknown) {
    const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
    const password = input?.password;
    if (typeof password === 'string' && Buffer.byteLength(password, 'utf8') > 256) throw new PasswordPolicyError('long');
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 256) {
        throw new Error('邮箱或密码格式不正确');
    }
    return { email, password };
}
export async function hashPassword(password: string) {
    const salt = randomBytes(16).toString('hex');
    const key = await scrypt(password, salt);
    return `scrypt:${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password: string, stored: string) {
    const [, salt, hex] = stored.split(':');
    const actual = await scrypt(password, salt);
    const expected = Buffer.from(hex, 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export async function createAccount(dbSource: Connection | Database, email: string, password: string, role: 'user' | 'admin' = 'user') {
    const db = asConnection(dbSource);
    const hash = await hashPassword(password);
    const userId = randomUUID(), tenantId = randomUUID(), now = new Date().toISOString();
    await db.transaction(async () => {
        await db.run('INSERT INTO users (id,email,password_hash,platform_role,created_at) VALUES (?,?,?,?,?)', [userId, email, hash, role, now]);
        if (await companyMode(db)) {
            if (role === 'admin')
                await db.run('INSERT INTO tenant_memberships VALUES (?,?,?,?)', [HISTORY_TENANT, userId, 'owner', now]);
        }
        else {
            await db.run('INSERT INTO tenants VALUES (?,?,?)', [tenantId, role === 'admin' ? '历史业务管理' : '个人工作空间', now]);
            await db.run('INSERT INTO tenant_memberships VALUES (?,?,?,?)', [tenantId, userId, 'owner', now]);
        }
    });
    return userId;
}
export async function newSession(dbSource: Connection | Database, userId: string) {
    const db = asConnection(dbSource);
    const tenant = await companyMode(db) ? await db.get("SELECT m.tenant_id FROM tenant_memberships m JOIN tenants t ON m.tenant_id=t.id WHERE m.user_id=? AND t.kind='company' ORDER BY t.created_at,t.id LIMIT 1", [userId]) as { tenant_id: string } | undefined
        : await db.get('SELECT tenant_id FROM tenant_memberships WHERE user_id=? LIMIT 1', [userId]) as { tenant_id: string } | undefined;
    const token = randomBytes(32).toString('base64url');
    await db.run('DELETE FROM user_sessions WHERE expires_at <= ?', [Date.now()]);
    await db.run('INSERT INTO user_sessions VALUES (?,?,?,?,?)', [tokenHash(token), userId, tenant?.tenant_id || 'waiting-room', Date.now() + SESSION_TTL * 1000, new Date().toISOString()]);
    return token;
}
export async function sessionUser(dbSource: Connection | Database, token?: string) {
    const db = asConnection(dbSource);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
        return null;
    const user = await db.get(`SELECT u.id,u.email,u.platform_role,s.tenant_id FROM user_sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.status='active'`, [tokenHash(token), Date.now()]) as {
        id: string;
        email: string;
        platform_role: string;
        tenant_id: string | null;
        tenant_role?: string;
    } | undefined;
    if (user && await companyMode(db)) {
        const membership = await db.get("SELECT m.role FROM tenant_memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.tenant_id=? AND t.kind='company'", [user.id, user.tenant_id]) as { role: string } | undefined;
        user.tenant_role = membership?.role;
        if (!membership)
            user.tenant_id = null;
    }
    return user;
}
async function companyMode(dbSource: Connection | Database) {
    const db = asConnection(dbSource);
    return Boolean(await db.get('SELECT 1 FROM auth_migrations WHERE version=2', []));
}
