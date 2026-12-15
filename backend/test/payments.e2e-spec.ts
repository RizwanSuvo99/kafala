import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { FakeClock } from '../src/common/clock.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('Payments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  let finance: string;
  let viewer: string;
  let workerId: string;
  const clock = new FakeClock(new Date('2026-12-14T22:30:00Z')); // 01:30 on 2026-12-15 in Riyadh
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (body: object, t = finance, headers: Record<string, string> = {}) =>
    api().post('/api/v1/payments').set({ ...auth(t), ...headers }).send(body);
  const pay = (over: object = {}) => ({ workerId, amount: 1000, date: '2026-12-10', method: 'Cash', ...over });
  const planOf = async () => (await api().get(`/api/v1/workers/${workerId}`).set(auth(finance)).expect(200)).body.data.plan;

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp({ clock });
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
    await prisma.$executeRawUnsafe('DELETE FROM "public"."payments"');
    await prisma.$executeRawUnsafe('ALTER SEQUENCE "public"."payment_code_seq" RESTART WITH 1');
    // W02: amount 6000, no payments => remaining 6000.
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W02' } });
    await prisma.payment.deleteMany({ where: { workerId: w.id } });
    await prisma.worker.update({ where: { id: w.id }, data: { amount: 6000 } });
    workerId = w.id;
  });

  it('creates a payment, raises plan.paid, returns the documented JSON and audits it', async () => {
    const before = (await planOf()).paid;
    const res = await post(pay({ amount: '1500.50', reference: ' REF-1 ', note: 'first' })).expect(201);
    const d = res.body.data;
    expect(d).toMatchObject({
      code: 'P000001',
      workerId,
      worker: { id: workerId, code: 'W02' },
      amount: 1500.5,
      date: '2026-12-10',
      method: 'Cash',
      reference: 'REF-1',
      note: 'first',
      voidedAt: null,
      voidedBy: null,
      voidReason: null,
    });
    expect(d.createdBy.fullName).toBe('Test finance');
    expect((await planOf()).paid).toBe(before + 1500.5);
    const rows = await prisma.auditLog.findMany({ where: { action: 'payment.created', entityId: d.id } });
    expect(rows).toHaveLength(1);
    expect((await api().get(`/api/v1/payments/${d.id}`).set(auth(viewer)).expect(200)).body.data.id).toBe(d.id);
    await api().get('/api/v1/payments/P000001').set(auth(viewer)).expect(200);
  });

  it('rejects an overpayment with the exact message', async () => {
    const res = await post(pay({ amount: 6000.01 })).expect(400);
    expect(res.body.error.fields.amount).toBe('Amount exceeds the remaining balance of SAR 6000.');
    await post(pay({ amount: 6000 })).expect(201);
    const again = await post(pay({ amount: 1 })).expect(400);
    expect(again.body.error.fields.amount).toBe('Amount exceeds the remaining balance of SAR 0.');
    expect(await prisma.payment.count({ where: { workerId } })).toBe(1);
  });

  it('validates amount, date, method and worker', async () => {
    const f = async (over: object) => (await post(pay(over)).expect(400)).body.error.fields;
    expect((await f({ amount: 0 })).amount).toBe('Enter an amount above 0.');
    expect((await f({ amount: -5 })).amount).toBe('Enter an amount above 0.');
    expect((await f({ amount: '1.234' })).amount).toBe('Enter an amount above 0.');
    expect((await f({ amount: 10000001 })).amount).toBe('Amount is too large.');
    expect((await f({ date: '' })).date).toBe('Enter a date.');
    expect((await f({ date: '2026-02-30' })).date).toBe('Enter a date.');
    expect((await f({ method: 'Bitcoin' })).method).toBe('This field is required.');
    expect((await f({ workerId: randomUUID() })).workerId).toBe('Choose a worker.');
    expect((await f({ workerId: undefined })).workerId).toBe('Choose a worker.');
  });

  it('"future" is judged in Asia/Riyadh: 2026-12-15 is allowed, 2026-12-16 is not', async () => {
    await post(pay({ date: '2026-12-15', amount: 100 })).expect(201);
    const res = await post(pay({ date: '2026-12-16' })).expect(400);
    expect(res.body.error.fields.date).toBe('A recorded payment cannot be dated in the future.');
    const stored = await prisma.payment.findFirstOrThrow({ where: { workerId } });
    expect(stored.paidOn.toISOString().slice(0, 10)).toBe('2026-12-15');
  });

  it('Idempotency-Key: a replay returns the same payment; a different body or user gets 409; a non-uuid gets 400', async () => {
    const key = randomUUID();
    const first = await post(pay(), finance, { 'Idempotency-Key': key }).expect(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    const second = await post(pay(), finance, { 'Idempotency-Key': key }).expect(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);
    expect(await prisma.payment.count({ where: { workerId } })).toBe(1);

    const other = await post(pay({ amount: 2 }), finance, { 'Idempotency-Key': key }).expect(409);
    expect(other.body.error.message).toBe('This request was already used with different details.');
    await post(pay(), admin, { 'Idempotency-Key': key }).expect(409);
    const bad = await post(pay(), finance, { 'Idempotency-Key': 'nope' }).expect(400);
    expect(bad.body.error.message).toBe('Idempotency-Key must be a UUID.');
    expect(bad.body.error.fields).toBeUndefined();
    expect(await prisma.payment.count({ where: { workerId } })).toBe(1);
  });

  it('two concurrent requests with the same key store one payment', async () => {
    const key = randomUUID();
    const rs = await Promise.all([1, 2].map(() => post(pay({ amount: 100 }), finance, { 'Idempotency-Key': key })));
    expect(rs.map((r) => r.status)).toEqual([201, 201]);
    expect(rs[0].body.data.id).toBe(rs[1].body.data.id);
    expect(await prisma.payment.count({ where: { workerId } })).toBe(1);
  });

  it('Idempotency-Key is case-insensitive: an upper-case replay returns the stored payment', async () => {
    const key = randomUUID();
    const first = await post(pay(), finance, { 'Idempotency-Key': key }).expect(201);
    const again = await post(pay(), finance, { 'Idempotency-Key': key.toUpperCase() }).expect(201);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await prisma.payment.count({ where: { workerId } })).toBe(1);
  });

  it('two parallel 6000 payments against a remaining of 6000: exactly one succeeds', async () => {
    const rs = await Promise.all([1, 2].map(() => post(pay({ amount: 6000 }))));
    expect(rs.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 400]);
    expect(await prisma.payment.count({ where: { workerId } })).toBe(1);
  });

  it('void excludes the payment from paid and the list; includeVoided shows it', async () => {
    const a = (await post(pay({ amount: 1000 })).expect(201)).body.data;
    const b = (await post(pay({ amount: 500 })).expect(201)).body.data;
    expect((await planOf()).paid).toBe(1500);
    const short = await api().post(`/api/v1/payments/${a.id}/void`).set(auth(finance)).send({ reason: 'x' }).expect(400);
    expect(short.body.error.fields.reason).toBeDefined();
    await api().post(`/api/v1/payments/${a.id}/void`).set(auth(hr)).send({ reason: 'Entered twice' }).expect(403);
    const v = await api().post(`/api/v1/payments/${a.id}/void`).set(auth(finance)).send({ reason: '  Entered twice  ' }).expect(200);
    expect(v.body.data.voidReason).toBe('Entered twice');
    expect(v.body.data.voidedAt).toBeTruthy();
    expect(v.body.data.voidedBy.fullName).toBe('Test finance');
    expect(await prisma.auditLog.count({ where: { action: 'payment.voided', entityId: a.id } })).toBe(1);
    const second = await api().post(`/api/v1/payments/${a.id}/void`).set(auth(finance)).send({ reason: 'again' }).expect(409);
    expect(second.body.error.message).toBe('This payment is already voided.');
    expect((await planOf()).paid).toBe(500);

    const list = await api().get(`/api/v1/payments?workerId=${workerId}`).set(auth(viewer)).expect(200);
    expect(list.body.data.map((p: { id: string }) => p.id)).toEqual([b.id]);
    expect(list.body.meta.totalAmount).toBe(500);
    const all = await api().get(`/api/v1/payments?workerId=${workerId}&includeVoided=true`).set(auth(viewer)).expect(200);
    expect(all.body.data).toHaveLength(2);
    expect(all.body.meta.totalAmount).toBe(500);
    // the freed balance can be paid again
    await post(pay({ amount: 5500 })).expect(201);
  });

  it('editing: balance check excludes the edited payment; voided and archived are 409', async () => {
    const a = (await post(pay({ amount: 5000 })).expect(201)).body.data;
    const patch = (id: string, body: object, t = finance) => api().patch(`/api/v1/payments/${id}`).set(auth(t)).send(body);
    await patch(a.id, { amount: 6000 }).expect(200);
    const over = await patch(a.id, { amount: 6000.5 }).expect(400);
    expect(over.body.error.fields.amount).toBe('Amount exceeds the remaining balance of SAR 6000.');
    const ok = await patch(a.id, { amount: 4000, method: 'SADAD', reference: null, date: '2026-12-01' }).expect(200);
    expect(ok.body.data).toMatchObject({ amount: 4000, method: 'SADAD', reference: null, date: '2026-12-01' });
    expect((await patch(a.id, { date: '2026-12-16' }).expect(400)).body.error.fields.date).toBe(
      'A recorded payment cannot be dated in the future.',
    );
    await patch(a.id, { amount: null }).expect(400);
    await patch(a.id, { amount: 1 }, hr).expect(403);
    expect(await prisma.auditLog.count({ where: { action: 'payment.updated', entityId: a.id } })).toBe(2);

    await prisma.worker.update({ where: { id: workerId }, data: { archivedAt: new Date() } });
    const arch = await patch(a.id, { amount: 10 }).expect(409);
    expect(arch.body.error.message).toBe('This worker is archived.');
    await post(pay()).expect(409);
    await prisma.worker.update({ where: { id: workerId }, data: { archivedAt: null } });

    await api().post(`/api/v1/payments/${a.id}/void`).set(auth(finance)).send({ reason: 'Wrong worker' }).expect(200);
    const voided = await patch(a.id, { amount: 10 }).expect(409);
    expect(voided.body.error.message).toBe('A voided payment cannot be edited.');
  });

  it('HR and Viewer cannot create (403); viewer can read', async () => {
    await post(pay(), hr).expect(403);
    await post(pay(), viewer).expect(403);
    await api().get('/api/v1/payments').set(auth(viewer)).expect(200);
    await api().get('/api/v1/payments').expect(401);
  });

  it('list: filters, sort, pagination, q and meta.totalAmount', async () => {
    await post(pay({ amount: 100, date: '2026-12-01', method: 'Cash', reference: 'INV-100%' })).expect(201);
    await post(pay({ amount: 300, date: '2026-12-05', method: 'SADAD', reference: 'inv-300' })).expect(201);
    await post(pay({ amount: 200, date: '2026-12-09', method: 'Cash' })).expect(201);
    const get = (qs: string) => api().get(`/api/v1/payments?workerId=${workerId}&${qs}`).set(auth(viewer)).expect(200);
    const dates = (r: request.Response) => r.body.data.map((p: { date: string }) => p.date);

    const all = await get('');
    expect(dates(all)).toEqual(['2026-12-09', '2026-12-05', '2026-12-01']);
    expect(all.body.meta).toMatchObject({ page: 1, pageSize: 20, total: 3, totalAmount: 600 });
    expect(dates(await get('sort=amount'))).toEqual(['2026-12-01', '2026-12-09', '2026-12-05']);
    expect(dates(await get('sort=-amount'))).toEqual(['2026-12-05', '2026-12-09', '2026-12-01']);
    const page = await get('pageSize=2&page=2');
    expect(dates(page)).toEqual(['2026-12-01']);
    expect(page.body.meta.totalAmount).toBe(600);
    const cash = await get('method=Cash');
    expect(cash.body.meta).toMatchObject({ total: 2, totalAmount: 300 });
    expect(dates(await get('from=2026-12-05&to=2026-12-09'))).toEqual(['2026-12-09', '2026-12-05']);
    expect(dates(await get('q=INV'))).toEqual(['2026-12-05', '2026-12-01']);
    expect(dates(await get('q=100%25'))).toEqual(['2026-12-01']);
    expect(dates(await get('q=%25'))).toEqual(['2026-12-01']);
    expect(dates(await get('q=p000002'))).toEqual(['2026-12-05']);
    const range = await api().get('/api/v1/payments?from=2026-12-09&to=2026-12-01').set(auth(viewer)).expect(400);
    expect(range.body.error.fields.to).toBe('The end date must be on or after the start date.');
    await api().get('/api/v1/payments?sort=bogus').set(auth(viewer)).expect(400);
    await api().get('/api/v1/payments?method=Bitcoin').set(auth(viewer)).expect(400);
    // by worker code too
    const byCode = await api().get('/api/v1/payments?workerId=W02').set(auth(viewer)).expect(200);
    expect(byCode.body.meta.total).toBe(3);
    await api().get('/api/v1/payments/P999999').set(auth(viewer)).expect(404);
  });
});
