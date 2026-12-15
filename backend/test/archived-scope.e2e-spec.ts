import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { FakeClock } from '../src/common/clock.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

/**
 * Spec section 7: archived workers are excluded from lists and totals. /payments, /expenses and their
 * meta.totalAmount follow the dashboard and reports; only workers:restore (Admin) sees an archived worker's records,
 * through a workerId filter or by id. Voiding an archived worker's payment is refused like editing it.
 */
describe('Archived workers: payments and expenses scope (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const t = {} as Record<'admin' | 'hr' | 'finance' | 'viewer', string>;
  const clock = new FakeClock(new Date('2026-12-14T21:30:00Z')); // 2026-12-15 in Riyadh
  const api = () => request(app.getHttpServer());
  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });
  const get = (path: string, tok: string) => api().get(`/api/v1${path}`).set(auth(tok));
  const list = async (path: string, tok = t.viewer) => (await get(path, tok).expect(200)).body;
  const dash = async () => (await get('/dashboard', t.admin).expect(200)).body.data.totals;
  const reportPaid = async () =>
    ((await get('/reports/summary', t.admin).expect(200)).body.data as { paid: number }[]).reduce((s, r) => s + r.paid, 0);

  let w03: { id: string; paid: number; expenses: number };
  let payCode: string;
  let expCode: string;

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp({ clock });
    prisma = app.get(PrismaService);
    for (const role of ['admin', 'hr', 'finance', 'viewer'] as const) t[role] = (await loginAs(app, role)).token;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE');
    for (const seq of ['worker_code_seq', 'payment_code_seq', 'expense_code_seq']) {
      await prisma.$executeRawUnsafe(`ALTER SEQUENCE "public"."${seq}" RESTART WITH 1`);
    }
    await seedSample(prisma, { today: '2026-12-15' });
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W03' } });
    // W03 gets one expense of its own (the sample's may sit on other workers).
    await api().post('/api/v1/expenses').set(auth(t.finance))
      .send({ workerId: w.id, category: 'Work permit', amount: 250, date: '2026-12-01', status: 'Paid' }).expect(201);
    const paid = await prisma.payment.aggregate({ where: { workerId: w.id, voidedAt: null }, _sum: { amount: true } });
    const exp = await prisma.expense.aggregate({ where: { workerId: w.id, deletedAt: null }, _sum: { amount: true } });
    w03 = { id: w.id, paid: paid._sum.amount?.toNumber() ?? 0, expenses: exp._sum.amount?.toNumber() ?? 0 };
    expect(w03.paid).toBeGreaterThan(0); // the sample gives W03 payments
    payCode = (await prisma.payment.findFirstOrThrow({ where: { workerId: w.id, voidedAt: null } })).code;
    expCode = (await prisma.expense.findFirstOrThrow({ where: { workerId: w.id, deletedAt: null } })).code;
  });

  const archive = () => api().post('/api/v1/workers/W03/archive').set(auth(t.admin)).expect(200);
  const big = 'pageSize=100';

  it('lists and meta.totalAmount drop the archived worker, and agree with the dashboard and reports', async () => {
    const payBefore = await list(`/payments?${big}`);
    const expBefore = await list(`/expenses?${big}`);
    expect(payBefore.meta.totalAmount).toBe((await dash()).paid);
    await archive();
    const payAfter = await list(`/payments?${big}`);
    const expAfter = await list(`/expenses?${big}`);
    expect(payAfter.meta.totalAmount).toBeCloseTo(payBefore.meta.totalAmount - w03.paid, 2);
    expect(expAfter.meta.totalAmount).toBeCloseTo(expBefore.meta.totalAmount - w03.expenses, 2);
    expect(payAfter.data.some((p: { workerId: string }) => p.workerId === w03.id)).toBe(false);
    expect(expAfter.data.some((x: { workerId: string }) => x.workerId === w03.id)).toBe(false);
    expect(payAfter.meta.total).toBe(payAfter.data.length);
    // The three views of "paid" agree after the archive.
    const d = await dash();
    expect(payAfter.meta.totalAmount).toBeCloseTo(d.paid, 2);
    expect(await reportPaid()).toBeCloseTo(d.paid, 2);
    // The same for Admin without a workerId filter: the exception is only for a filter naming the archived worker.
    expect((await list(`/payments?${big}`, t.admin)).meta.totalAmount).toBeCloseTo(d.paid, 2);
  });

  it('a workerId filter on the archived worker: Admin (workers:restore) sees its rows, other roles see none', async () => {
    await archive();
    for (const key of [w03.id, 'W03']) {
      const pay = await list(`/payments?workerId=${key}&${big}`, t.admin);
      expect(pay.meta.total).toBeGreaterThan(0);
      expect(pay.meta.totalAmount).toBeCloseTo(w03.paid, 2);
      const exp = await list(`/expenses?workerId=${key}&${big}`, t.admin);
      expect(exp.meta.totalAmount).toBeCloseTo(w03.expenses, 2);
      expect(exp.data.length).toBeGreaterThan(0);
    }
    for (const role of ['hr', 'finance', 'viewer'] as const) {
      const pay = await list(`/payments?workerId=${w03.id}`, t[role]);
      expect(pay.data, role).toEqual([]);
      expect(pay.meta).toMatchObject({ total: 0, totalAmount: 0 });
      const exp = await list(`/expenses?workerId=${w03.id}`, t[role]);
      expect(exp.data, role).toEqual([]);
      expect(exp.meta).toMatchObject({ total: 0, totalAmount: 0 });
    }
  });

  it('GET /payments/:id and /expenses/:id return 404 for an archived worker without workers:restore', async () => {
    await get(`/payments/${payCode}`, t.hr).expect(200);
    await archive();
    for (const role of ['hr', 'finance', 'viewer'] as const) {
      const r = await get(`/payments/${payCode}`, t[role]).expect(404);
      expect(r.body.error.message).toBe('Not found.');
      await get(`/expenses/${expCode}`, t[role]).expect(404);
    }
    expect((await get(`/payments/${payCode}`, t.admin).expect(200)).body.data.code).toBe(payCode);
    expect((await get(`/expenses/${expCode}`, t.admin).expect(200)).body.data.code).toBe(expCode);
  });

  it('voiding an archived worker\'s payment returns 409 (same message as edit) and changes nothing', async () => {
    await archive();
    for (const tok of [t.finance, t.admin]) {
      const r = await api().post(`/api/v1/payments/${payCode}/void`).set(auth(tok)).send({ reason: 'Wrong entry' }).expect(409);
      expect(r.body.error.message).toBe('This worker is archived.');
    }
    const edit = await api().patch(`/api/v1/payments/${payCode}`).set(auth(t.admin)).send({ note: 'x' }).expect(409);
    expect(edit.body.error.message).toBe('This worker is archived.');
    expect((await prisma.payment.findUniqueOrThrow({ where: { code: payCode } })).voidedAt).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'payment.voided' } })).toBe(0);
  });

  it('expense edit and delete on an archived worker stay allowed (ruling)', async () => {
    await archive();
    await api().patch(`/api/v1/expenses/${expCode}`).set(auth(t.finance)).send({ status: 'Planned' }).expect(200);
    await api().delete(`/api/v1/expenses/${expCode}`).set(auth(t.finance)).expect(204);
  });

  it('restoring the worker brings its payments and expenses back into the lists and totals', async () => {
    const before = await list(`/payments?${big}`);
    await archive();
    await api().post('/api/v1/workers/W03/restore').set(auth(t.admin)).expect(200);
    expect((await list(`/payments?${big}`)).meta.totalAmount).toBe(before.meta.totalAmount);
    await get(`/payments/${payCode}`, t.viewer).expect(200);
    await api().post(`/api/v1/payments/${payCode}/void`).set(auth(t.finance)).send({ reason: 'Wrong entry' }).expect(200);
  });
});
