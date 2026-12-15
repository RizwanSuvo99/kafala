import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { loginAs } from './helpers/auth.js';
import { createTestApp } from './helpers/app.js';
import { createTestPrisma, resetDb } from './helpers/db.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { seedSample } from '../prisma/seed.js';
import type { RoleKey } from '../src/roles/permissions.js';

const UNIFIED = 'A Unified National Number has 10 digits and starts with 7.';

describe('Company, settings, nationalities (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await app.close();
  });

  it('requires authentication', async () => {
    for (const p of ['/company', '/settings', '/nationalities']) {
      await api().get(`/api/v1${p}`).expect(401);
    }
  });

  it.each(['admin', 'hr', 'finance', 'viewer'] as RoleKey[])('%s can GET all three', async (role) => {
    const { token } = await loginAs(app, role);
    const c = await api().get('/api/v1/company').set(auth(token)).expect(200);
    expect(Object.keys(c.body.data).sort()).toEqual(['name', 'type', 'unifiedNumber']);
    const s = await api().get('/api/v1/settings').set(auth(token)).expect(200);
    expect(s.body.data).toEqual({
      installmentAmount: 6000,
      iqamaAlertDays: expect.any(Number),
      sampleResetEnabled: expect.any(Boolean),
      resetEmailEnabled: true, // not production: the development mailer writes the link to the log
      hasSampleData: expect.any(Boolean),
    });
    const n = await api().get('/api/v1/nationalities').set(auth(token)).expect(200);
    expect(n.body.data).toHaveLength(3);
    expect(Object.keys(n.body.data[0]).sort()).toEqual(['adjective', 'code', 'label', 'slug']);
  });

  it('non-admins cannot PATCH company', async () => {
    for (const role of ['hr', 'finance', 'viewer'] as RoleKey[]) {
      const { token } = await loginAs(app, role);
      await api().patch('/api/v1/company').set(auth(token)).send({ name: 'Nope Co' }).expect(403);
    }
  });

  it('admin PATCH updates, trims, audits company.update with a diff', async () => {
    const { token, user } = await loginAs(app, 'admin');
    const res = await api()
      .patch('/api/v1/company')
      .set(auth(token))
      .send({ name: '  New Name Co  ', type: 'LLC', unifiedNumber: ' 7012345678 ' })
      .expect(200);
    expect(res.body.data).toEqual({ name: 'New Name Co', type: 'LLC', unifiedNumber: '7012345678' });
    const got = await api().get('/api/v1/company').set(auth(token)).expect(200);
    expect(got.body.data).toEqual(res.body.data);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'company.update' } });
    expect(row.actorId).toBe(user.id);
    expect(row.entityType).toBe('company');
    expect(JSON.stringify(row.changes)).toContain('New Name Co');
    // partial update
    const p = await api().patch('/api/v1/company').set(auth(token)).send({ name: 'Second Name' }).expect(200);
    expect(p.body.data.unifiedNumber).toBe('7012345678');
  });

  it('rejects invalid values with field errors', async () => {
    const { token } = await loginAs(app, 'admin');
    for (const bad of ['6012345678', '701234567', '70123456789', 'abcdefghij']) {
      const r = await api().patch('/api/v1/company').set(auth(token)).send({ unifiedNumber: bad }).expect(400);
      expect(r.body.error.fields.unifiedNumber).toBe(UNIFIED);
    }
    const n = await api().patch('/api/v1/company').set(auth(token)).send({ name: 'x' }).expect(400);
    expect(n.body.error.fields.name).toBeDefined();
    const t = await api().patch('/api/v1/company').set(auth(token)).send({ type: 'x' }).expect(400);
    expect(t.body.error.fields.type).toBeDefined();
  });

  it('nationalities are ordered by sortOrder', async () => {
    const { token } = await loginAs(app, 'viewer');
    const n = await api().get('/api/v1/nationalities').set(auth(token)).expect(200);
    const rows = await prisma.nationality.findMany({ orderBy: { sortOrder: 'asc' } });
    expect(n.body.data.map((x: { code: string }) => x.code)).toEqual(rows.map((r) => r.code));
  });

  it('sampleResetEnabled is true in the test environment (ALLOW_SAMPLE_RESET=true, not production)', async () => {
    const { token } = await loginAs(app, 'viewer');
    const r = await api().get('/api/v1/settings').set(auth(token)).expect(200);
    expect(r.body.data.sampleResetEnabled).toBe(true);
  });

  it('an empty or unchanged PATCH /company changes nothing and writes no audit row (M10)', async () => {
    const { token } = await loginAs(app, 'admin');
    const before = (await api().get('/api/v1/company').set(auth(token)).expect(200)).body.data;
    const count = () => prisma.auditLog.count({ where: { action: 'company.update' } });
    const n = await count();
    const empty = await api().patch('/api/v1/company').set(auth(token)).send({}).expect(200);
    expect(empty.body.data).toEqual(before);
    const same = await api().patch('/api/v1/company').set(auth(token)).send({ name: before.name }).expect(200);
    expect(same.body.data).toEqual(before);
    expect(await count()).toBe(n);
    expect((await api().get('/api/v1/company').set(auth(token)).expect(200)).body.data).toEqual(before);
  });

  it('GET /settings hasSampleData follows the non-archived sample workers (M4 banner)', async () => {
    const { token } = await loginAs(app, 'viewer');
    const flag = async () => (await api().get('/api/v1/settings').set(auth(token)).expect(200)).body.data.hasSampleData;
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE');
    expect(await flag()).toBe(false);
    await seedSample(prisma, { today: '2026-12-15' });
    expect(await flag()).toBe(true);
    await prisma.worker.updateMany({ where: { recordStatus: 'sample' }, data: { archivedAt: new Date() } });
    expect(await flag()).toBe(false);
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE');
  });

  it('GET /auth/forgot-password is public and says whether reset emails are sent (true outside production)', async () => {
    const r = await api().get('/api/v1/auth/forgot-password').expect(200);
    expect(r.body.data).toEqual({ resetEmailEnabled: true });
  });
});
