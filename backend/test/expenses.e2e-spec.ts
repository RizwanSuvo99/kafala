import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('Expenses (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  let finance: string;
  let viewer: string;
  let workerId: string;
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (body: object, t = hr) => api().post('/api/v1/expenses').set(auth(t)).send(body);
  const patch = (id: string, body: object, t = hr) => api().patch(`/api/v1/expenses/${id}`).set(auth(t)).send(body);
  const del = (id: string, t = finance) => api().delete(`/api/v1/expenses/${id}`).set(auth(t));
  const exp = (over: object = {}) => ({
    workerId,
    category: 'Government fee',
    amount: 250,
    date: '2026-12-10',
    status: 'Planned',
    ...over,
  });

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
    prisma = app.get(PrismaService);
    admin = (await loginAs(app, 'admin')).token;
    hr = (await loginAs(app, 'hr')).token;
    finance = (await loginAs(app, 'finance')).token;
    viewer = (await loginAs(app, 'viewer')).token;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE');
    await prisma.$executeRawUnsafe('ALTER SEQUENCE "public"."worker_code_seq" RESTART WITH 1');
    await seedSample(prisma, { today: '2026-12-15' });
    await prisma.$executeRawUnsafe('DELETE FROM "public"."expenses"');
    await prisma.$executeRawUnsafe('ALTER SEQUENCE "public"."expense_code_seq" RESTART WITH 1');
    workerId = (await prisma.worker.findUniqueOrThrow({ where: { code: 'W02' } })).id;
  });

  it('HR creates: documented JSON, code X000001, audited; HR updates Planned -> Paid', async () => {
    const res = await post({ ...exp(), amount: '250.50', note: ' renewal ' }).expect(201);
    const d = res.body.data;
    expect(d).toMatchObject({
      code: 'X000001',
      workerId,
      worker: { id: workerId, code: 'W02' },
      category: 'Government fee',
      amount: 250.5,
      date: '2026-12-10',
      status: 'Planned',
      note: 'renewal',
    });
    expect(typeof d.worker.name).toBe('string');
    expect(typeof d.createdAt).toBe('string');
    expect(await prisma.auditLog.count({ where: { action: 'expense.created', entityId: d.id } })).toBe(1);

    const up = await patch(d.id, { status: 'Paid' }).expect(200);
    expect(up.body.data).toMatchObject({ status: 'Paid', amount: 250.5, note: 'renewal' });
    expect(await prisma.auditLog.count({ where: { action: 'expense.updated', entityId: d.id } })).toBe(1);
    // no-op patch writes no audit row
    await patch(d.id, { status: 'Paid' }).expect(200);
    expect(await prisma.auditLog.count({ where: { action: 'expense.updated', entityId: d.id } })).toBe(1);
    // by code, future dates allowed
    await api().get('/api/v1/expenses/x000001').set(auth(viewer)).expect(200);
    await patch(d.id, { date: '2027-03-01' }).expect(200);
    // worker cannot change
    const w = await patch(d.id, { workerId: 'W03' }).expect(400);
    expect(w.body.error.fields).toBeDefined();
  });

  it('validation: amount 0, bad date, missing worker, enums, long note', async () => {
    const r = await post(exp({ amount: 0 })).expect(400);
    expect(r.body.error.message).toBe('Please correct the highlighted fields.');
    expect(r.body.error.fields.amount).toBe('Enter an amount above 0.');
    expect((await post(exp({ amount: '1.234' })).expect(400)).body.error.fields.amount).toBe('Enter an amount above 0.');
    expect((await post(exp({ amount: 20000000 })).expect(400)).body.error.fields.amount).toBe('Amount is too large.');
    expect((await post(exp({ date: '2026-02-30' })).expect(400)).body.error.fields.date).toBe('Enter a date.');
    expect((await post(exp({ workerId: '' })).expect(400)).body.error.fields.workerId).toBe('Choose a worker.');
    expect((await post(exp({ workerId: 'W99' })).expect(400)).body.error.fields.workerId).toBe('Choose a worker.');
    expect((await post(exp({ category: 'Fun' })).expect(400)).body.error.fields.category).toBeDefined();
    expect((await post(exp({ status: 'Maybe' })).expect(400)).body.error.fields.status).toBeDefined();
    expect((await post(exp({ note: 'x'.repeat(501) })).expect(400)).body.error.fields.note).toBe('Use 500 characters or fewer.');
    const { workerId: _w, ...noWorker } = exp();
    expect((await post(noWorker).expect(400)).body.error.fields.workerId).toBe('Choose a worker.');
    const d = (await post(exp()).expect(201)).body.data;
    expect((await patch(d.id, { amount: 0 }).expect(400)).body.error.fields.amount).toBe('Enter an amount above 0.');
    expect((await patch(d.id, { amount: null }).expect(400)).body.error.fields.amount).toBe('Enter an amount above 0.');
    expect(await prisma.expense.count()).toBe(1);
  });

  it('permissions: viewer 403 on write; HR cannot delete; Finance deletes (204) and Admin too', async () => {
    await post(exp(), viewer).expect(403);
    const a = (await post(exp()).expect(201)).body.data;
    await patch(a.id, { status: 'Paid' }, viewer).expect(403);
    await del(a.id, hr).expect(403);
    await del(a.id, viewer).expect(403);
    await del(a.id, finance).expect(204);
    const b = (await post(exp(), admin).expect(201)).body.data;
    await del(b.id, admin).expect(204);
    await api().get('/api/v1/expenses').expect(401);
    await api().get('/api/v1/expenses').set(auth(viewer)).expect(200);
  });

  it('soft delete: absent from list and totals; GET/PATCH/DELETE then 404; audited; row kept', async () => {
    const a = (await post(exp({ amount: 100 })).expect(201)).body.data;
    const b = (await post(exp({ amount: 300 })).expect(201)).body.data;
    const before = await api().get(`/api/v1/expenses?workerId=${workerId}`).set(auth(viewer)).expect(200);
    expect(before.body.meta).toMatchObject({ total: 2, totalAmount: 400 });
    await del(a.id).expect(204);
    const after = await api().get(`/api/v1/expenses?workerId=${workerId}`).set(auth(viewer)).expect(200);
    expect(after.body.data.map((x: { id: string }) => x.id)).toEqual([b.id]);
    expect(after.body.meta).toMatchObject({ total: 1, totalAmount: 300 });
    await api().get(`/api/v1/expenses/${a.id}`).set(auth(viewer)).expect(404);
    await api().get(`/api/v1/expenses/${a.code}`).set(auth(viewer)).expect(404);
    await patch(a.id, { amount: 5 }).expect(404);
    await del(a.id).expect(404);
    expect(await prisma.auditLog.count({ where: { action: 'expense.deleted', entityId: a.id } })).toBe(1);
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: a.id } })).deletedAt).not.toBeNull();
    // worker activity excludes it too
    const act = await api().get(`/api/v1/workers/${workerId}/activity`).set(auth(viewer)).expect(200);
    expect(act.body.data.expenses.map((x: { id: string }) => x.id)).toEqual([b.id]);
  });

  it('archived worker: create 409, edit and delete of existing allowed', async () => {
    const a = (await post(exp()).expect(201)).body.data;
    await prisma.worker.update({ where: { id: workerId }, data: { archivedAt: new Date() } });
    const r = await post(exp()).expect(409);
    expect(r.body.error.message).toBe('This worker is archived.');
    await patch(a.id, { status: 'Paid' }).expect(200);
    await del(a.id).expect(204);
  });

  it('list: filters, sort, pagination, meta.totalAmount, range validation', async () => {
    const w3 = (await prisma.worker.findUniqueOrThrow({ where: { code: 'W03' } })).id;
    await post(exp({ amount: 100, date: '2026-12-01', category: 'Work permit', status: 'Paid' })).expect(201);
    await post(exp({ amount: 300, date: '2026-12-05', category: 'Government fee', status: 'Planned' })).expect(201);
    await post(exp({ amount: 200, date: '2026-12-09', category: 'Work permit', status: 'Planned', workerId: w3 })).expect(201);
    const get = (qs: string) => api().get(`/api/v1/expenses?${qs}`).set(auth(viewer)).expect(200);
    const dates = (r: request.Response) => r.body.data.map((x: { date: string }) => x.date);
    const all = await get('');
    expect(dates(all)).toEqual(['2026-12-09', '2026-12-05', '2026-12-01']);
    expect(all.body.meta).toMatchObject({ page: 1, pageSize: 20, total: 3, totalAmount: 600 });
    expect(dates(await get('sort=amount'))).toEqual(['2026-12-01', '2026-12-09', '2026-12-05']);
    expect(dates(await get('sort=-amount'))).toEqual(['2026-12-05', '2026-12-09', '2026-12-01']);
    const page = await get('pageSize=2&page=2');
    expect(dates(page)).toEqual(['2026-12-01']);
    expect(page.body.meta.totalAmount).toBe(600);
    expect((await get('category=Work%20permit')).body.meta).toMatchObject({ total: 2, totalAmount: 300 });
    expect((await get('status=Paid')).body.meta).toMatchObject({ total: 1, totalAmount: 100 });
    expect((await get('workerId=W03')).body.meta).toMatchObject({ total: 1, totalAmount: 200 });
    expect((await get(`workerId=${workerId}`)).body.meta.total).toBe(2);
    expect(dates(await get('from=2026-12-05&to=2026-12-09'))).toEqual(['2026-12-09', '2026-12-05']);
    for (const url of ['/api/v1/expenses?from=2026-12-09&to=2026-12-01']) {
      const r = await api().get(url).set(auth(viewer)).expect(400);
      expect(r.body.error.fields.to).toBe('The end date must be on or after the start date.');
    }
    await api().get('/api/v1/expenses?sort=bogus').set(auth(viewer)).expect(400);
    await api().get('/api/v1/expenses?category=Fun').set(auth(viewer)).expect(400);
    await api().get('/api/v1/expenses?status=Maybe').set(auth(viewer)).expect(400);
    await api().get('/api/v1/expenses/X999999').set(auth(viewer)).expect(404);
  });
});
