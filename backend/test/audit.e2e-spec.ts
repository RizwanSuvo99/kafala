import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuditService } from '../src/audit/audit.service.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('audit log', () => {
  let app: INestApplication;
  let audit: AuditService;
  let prisma: PrismaService;

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
    audit = app.get(AuditService);
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await app.close();
  });

  const base = { entityType: 'worker', summary: 's' };

  it('record inside a transaction that throws leaves no row', async () => {
    await expect(
      prisma.tx(async (tx) => {
        await audit.record(tx, { ...base, actorId: null, action: 'worker.rolled_back' });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await prisma.auditLog.count({ where: { action: 'worker.rolled_back' } })).toBe(0);
  });

  it('GET /audit is 403 for HR and 200 with paging for Admin', async () => {
    const hr = await loginAs(app, 'hr');
    const admin = await loginAs(app, 'admin');
    await request(app.getHttpServer())
      .get('/api/v1/audit')
      .set('Authorization', `Bearer ${hr.token}`)
      .expect(403);
    for (let i = 0; i < 3; i++)
      await audit.record(prisma, { ...base, actorId: admin.user.id, action: 'worker.created', entityId: `W${i}`, changes: { a: { from: 1, to: 2 } } });
    const res = await request(app.getHttpServer())
      .get('/api/v1/audit?pageSize=2&entityType=worker')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toMatchObject({ page: 1, pageSize: 2, sort: '-at' });
    expect(res.body.meta.total).toBeGreaterThanOrEqual(3);
    expect(res.body.data[0]).toMatchObject({
      actor: { id: admin.user.id, fullName: expect.any(String) },
      action: 'worker.created',
      entityType: 'worker',
    });
    expect(typeof res.body.data[0].id).toBe('string');
    const f = await request(app.getHttpServer())
      .get(`/api/v1/audit?entityId=W1&actor=${admin.user.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(f.body.data).toHaveLength(1);
  });

  it('from/to filter by Riyadh calendar day, inclusive', async () => {
    const admin = await loginAs(app, 'admin');
    // 2026-03-10 21:30Z is 00:30 on 03-11 in Riyadh.
    await prisma.auditLog.create({ data: { action: 'x.edge', entityType: 'edge', at: new Date('2026-03-10T21:30:00Z') } });
    const get = (q: string) =>
      request(app.getHttpServer()).get(`/api/v1/audit?entityType=edge&${q}`).set('Authorization', `Bearer ${admin.token}`);
    expect((await get('from=2026-03-11&to=2026-03-11')).body.data).toHaveLength(1);
    expect((await get('from=2026-03-10&to=2026-03-10')).body.data).toHaveLength(0);
    await get('from=bad').expect(400);
    const bad = await get('from=2026-13-45').expect(400);
    expect(bad.body.error.fields.from).toBe('Enter a date.');
    const rev = await get('from=2026-03-12&to=2026-03-11').expect(400);
    expect(rev.body.error.fields.to).toBe('The end date must be on or after the start date.');
  });

  it('GET /audit never returns redacted keys', async () => {
    const admin = await loginAs(app, 'admin');
    await audit.record(prisma, {
      ...base,
      actorId: null,
      action: 'worker.nested',
      entityId: 'NEST',
      changes: { a: { passwordHash: 'x', token: 'y', ok: 1 } },
    });
    const res = await request(app.getHttpServer())
      .get('/api/v1/audit?entityId=NEST')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(res.body.data[0].changes).toEqual({ a: { ok: 1 } });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|"token"/);
  });

  it('recent("finance") returns only payment.* and expense.* actions', async () => {
    await prisma.auditLog.deleteMany({});
    for (const action of ['payment.created', 'expense.created', 'worker.created', 'auth.login'])
      await audit.record(prisma, { ...base, actorId: null, action });
    const names = async (scope: 'all' | 'workers' | 'finance' | 'nonAuth') =>
      (await audit.recent({ scope, limit: 10 })).map((r) => r.action).sort();
    expect(await names('finance')).toEqual(['expense.created', 'payment.created']);
    expect(await names('workers')).toEqual(['worker.created']);
    expect(await names('nonAuth')).toEqual(['expense.created', 'payment.created', 'worker.created']);
    expect(await names('all')).toHaveLength(4);
    expect(await audit.recent({ scope: 'all', limit: 2 })).toHaveLength(2);
  });
});
