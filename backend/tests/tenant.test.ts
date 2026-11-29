import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { BusinessDatabase } from '../src/db/business.js';
import { asConnection } from '../src/db/connection.js';
import { eq } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import { initSqliteSchema } from '../src/db/sqlite-schema.js';
import { migrateAuth } from '../src/db/auth-migrations.js';
import { migrateTenants, HISTORY_TENANT, TENANT_TABLES } from '../src/db/tenant-migrations.js';
import { tenantContext, companyJob } from '../src/services/tenant-context.js';
import { createAccount } from '../src/services/auth.js';
import { assertMediaOwner, mediaPath, localMediaReference } from '../src/utils/tenant-media.js';
import { signedMediaUrl, verifyMediaSignature } from '../src/services/media-signatures.js';
import { rememberSecret, redactSecrets } from '../src/utils/secrets.js';
test('租户查询、事务、关联约束、并发后台上下文及媒体签名', async () => {
    const sqlite = new Database(':memory:');
    try {
        migrateAuth(sqlite);
        initSqliteSchema(sqlite);
        await createAccount(sqlite, 'admin@example.test', 'admin-test-password', 'admin');
        await createAccount(sqlite, 'legacy@example.test', 'legacy-test-password');
        const legacyTenant = (sqlite.prepare("SELECT tenant_id FROM tenant_memberships WHERE user_id=(SELECT id FROM users WHERE email='legacy@example.test')").get() as any).tenant_id;
        const ts = new Date().toISOString();
        sqlite.prepare('INSERT INTO dramas(id,title,created_at,updated_at) VALUES(42,?,?,?)').run('历史项目', ts, ts);
        migrateTenants(sqlite);
        migrateTenants(sqlite);
        const tenantsBeforeRegistration = (sqlite.prepare('SELECT COUNT(*) n FROM tenants').get() as any).n;
        await createAccount(sqlite, 'waiting@example.test', 'waiting-test-password');
        assert.equal((sqlite.prepare('SELECT COUNT(*) n FROM tenants').get() as any).n, tenantsBeforeRegistration);
        assert.deepEqual(sqlite.prepare('SELECT id,title,tenant_id FROM dramas').all(), [{ id: 42, title: '历史项目', tenant_id: HISTORY_TENANT }]);
        assert.equal((sqlite.prepare('SELECT kind FROM tenants WHERE id=?').get(legacyTenant) as any).kind, 'legacy_personal');
        for (const id of ['company-a', 'company-b'])
            sqlite.prepare("INSERT INTO tenants(id,name,created_at,kind) VALUES(?,?,?,'company')").run(id, id, ts);
        const db = new BusinessDatabase(asConnection(sqlite));
        await assert.rejects(async () => await db.select().from(schema.dramas).all());
        const run = <T>(id: string, fn: () => T) => tenantContext.run({ tenantId: id }, fn);
        await run('company-a', () => rememberSecret('synthetic-A-secret'));
        assert.equal(await run('company-a', () => redactSecrets('synthetic-A-secret')), '[已隐藏]');
        assert.equal(await run('company-b', () => redactSecrets('synthetic-A-secret')), 'synthetic-A-secret');
        const idA = await run('company-a', async () => Number((await db.insert(schema.dramas).values({ title: 'A', createdAt: ts, updatedAt: ts }).run()).lastInsertRowid));
        const idB = await run('company-b', async () => Number((await db.insert(schema.dramas).values({ title: 'B', createdAt: ts, updatedAt: ts }).run()).lastInsertRowid));
        assert.deepEqual(await run('company-a', async () => (await db.select().from(schema.dramas).all()).map(row => row.id)), [idA]);
        const heldQuery = run('company-a', () => db.select().from(schema.dramas));
        await assert.rejects(async () => await run('company-b', async () => await heldQuery.all()));
        assert.equal(await run('company-a', async () => await db.select().from(schema.dramas).where(eq(schema.dramas.id, idB)).get()), undefined);
        assert.equal(await run('company-a', async () => (await db.update(schema.dramas).set({ title: 'bad' }).where(eq(schema.dramas.id, idB)).run()).changes), 0);
        assert.equal(await run('company-a', async () => (await db.delete(schema.dramas).where(eq(schema.dramas.id, idB)).run()).changes), 0);
        await assert.rejects(async () => await run('company-a', async () => await db.insert(schema.characters).values({ dramaId: idB, name: 'bad', createdAt: ts, updatedAt: ts }).run()));
        await assert.rejects(async () => await run('company-a', async () => await db.insert(schema.dramas).values({ tenantId: 'company-b', title: 'bad', createdAt: ts, updatedAt: ts }).run()));
        const epA = await run('company-a', async () => Number((await db.insert(schema.episodes).values({ dramaId: idA, episodeNumber: 1, title: 'A', createdAt: ts, updatedAt: ts }).run()).lastInsertRowid));
        await run('company-b', async () => await db.insert(schema.episodes).values({ dramaId: idB, episodeNumber: 1, title: 'B', createdAt: ts, updatedAt: ts }).run());
        const joined = await run('company-a', async () => await db.select({ id: schema.episodes.id }).from(schema.episodes).innerJoin(schema.dramas, eq(schema.dramas.id, schema.episodes.dramaId)).all());
        assert.deepEqual(joined, [{ id: epA }]);
        await run('company-a', async () => await db.transaction(async (tx) => { await tx.update(schema.dramas).set({ description: 'own transaction' }).run(); }));
        assert.equal((await run('company-b', async () => await db.select().from(schema.dramas).get()))?.description, null);
        await Promise.all(['company-a', 'company-b'].map(async (id, i) => await run(id, () => companyJob(async () => {
            await new Promise(resolve => setTimeout(resolve, i ? 5 : 20));
            await db.insert(schema.sysTask).values({ type: 'image', prompt: id, createdAt: ts, updatedAt: ts }).run();
            assert.deepEqual((await db.select().from(schema.sysTask).all()).map(t => t.prompt), [id]);
        }))));
        let valid = true;
        await tenantContext.run({ tenantId: 'company-a', validate: () => valid }, async () => {
            const pending = db.select().from(schema.dramas);
            valid = false;
            await assert.rejects(async () => await pending.all());
        });
        const resource = 'static/tenants/company-a/uploads/image.png';
        assert.equal(localMediaReference('http://localhost:5679/' + resource), resource);
        assert.equal(localMediaReference('https://external.example/static/image.png'), null);
        const signed = await run('company-a', async () => await signedMediaUrl(sqlite, resource, 'https://example.invalid'));
        assert.equal(await verifyMediaSignature(sqlite, new URL(signed)), 'company-a');
        const forged = new URL(signed);
        forged.pathname = '/static/tenants/company-b/uploads/image.png';
        assert.equal(await verifyMediaSignature(sqlite, forged), null);
        const expired = new URL(signed);
        expired.searchParams.set('me', '1');
        assert.equal(await verifyMediaSignature(sqlite, expired), null);
        await assert.rejects(async () => await run('company-b', () => assertMediaOwner(resource)));
        await assert.rejects(async () => await run('company-a', () => assertMediaOwner('static/old.png')));
        assert.equal(await run(HISTORY_TENANT, () => assertMediaOwner('static/old.png')), 'static/old.png');
        for (const resource of ['static/../huobao.sqlite3', 'static/%2e%2e/secret', 'static/x\\..\\secret'])
            assert.throws(() => mediaPath(resource));
        for (const table of TENANT_TABLES)
            assert.ok((sqlite.prepare(`PRAGMA table_info("${table}")`).all() as any[]).some(c => c.name === 'tenant_id'));
    }
    finally {
        sqlite.close();
    }
});
