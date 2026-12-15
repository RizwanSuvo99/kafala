import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';
import { PrismaService } from '../src/database/prisma.service.js';

describe('Update Kafala amount (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  let finance: string;
  const api = () => request(app.getHttpServer());
  const patch = (key: string, body: unknown, t = finance) =>
    api().patch(`/api/v1/workers/${key}/amount`).set({ Authorization: `Bearer ${t}` }).send(body as object);
  const auditRows = (entityId: string) => prisma.auditLog.findMany({ where: { action: 'worker.amount', entityId } });

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
    prisma = app.get(PrismaService);
    admin = (await loginAs(app, 'admin')).token;
    hr = (await loginAs(app, 'hr')).token;
    finance = (await loginAs(app, 'finance')).token;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE');
    await prisma.$executeRawUnsafe('ALTER SEQUENCE "public"."worker_code_seq" RESTART WITH 1');
    await seedSample(prisma, { today: '2026-12-15' });
  });

  it('finance can update; HR gets 403', async () => {
    await patch('W01', { amount: 20000 }, hr).expect(403);
    const res = await patch('W01', { amount: 20000 }).expect(200);
    expect(res.body.data.code).toBe('W01');
    expect(res.body.data.amount).toBe(20000);
  });

  it('rejects an amount below what is already paid', async () => {
    const res = await patch('W01', { amount: 11000 }).expect(400);
    expect(res.body.error.fields.amount).toBe('Amount cannot be lower than the SAR 12000 already paid.');
    expect((await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } })).amount.toNumber()).not.toBe(11000);
    expect(await auditRows((await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } })).id)).toHaveLength(0);
  });

  it('30000 -> 36000 makes the plan months 6, and audits the change', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W02' } });
    await prisma.payment.deleteMany({ where: { workerId: w.id } });
    await prisma.worker.update({ where: { id: w.id }, data: { amount: 30000 } });
    const res = await patch('W02', { amount: '36000' }, admin).expect(200);
    expect(res.body.data.plan.months).toBe(6);
    const rows = await auditRows(w.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].changes).toEqual({ amount: { from: 30000, to: 36000 } });
  });

  it('unchanged amount returns 200 without an audit row', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } });
    await patch('W01', { amount: w.amount.toNumber() }).expect(200);
    expect(await auditRows(w.id)).toHaveLength(0);
  });

  it('validates the amount and requires it', async () => {
    expect((await patch('W01', { amount: 'abc' }).expect(400)).body.error.fields.amount).toBe('Enter an amount of 0 or more, with up to 2 decimals.');
    expect((await patch('W01', { amount: 20000000 }).expect(400)).body.error.fields.amount).toBe('Amount is too large.');
    expect((await patch('W01', { amount: 1.234 }).expect(400)).body.error.fields.amount).toBe('Enter an amount of 0 or more, with up to 2 decimals.');
    expect((await patch('W01', { amount: null }).expect(400)).body.error.fields.amount).toBe('This field is required.');
    expect((await patch('W01', {}).expect(400)).body.error.fields.amount).toBe('This field is required.');
  });

  it('404 for unknown worker, 409 for archived', async () => {
    await patch('W99', { amount: 20000 }).expect(404);
    await api().post('/api/v1/workers/W03/archive').set({ Authorization: `Bearer ${admin}` }).expect(200);
    const res = await patch('W03', { amount: 20000 }, admin).expect(409);
    expect(res.body.error.message).toBe('Restore this worker before editing.');
  });

  it('a verified worker drops to entered when finance changes the amount; admin keeps it verified', async () => {
    const adminUser = await prisma.user.findFirstOrThrow({ where: { email: { contains: 'admin' } } });
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } });
    const verify = () => prisma.worker.update({ where: { id: w.id }, data: { recordStatus: 'verified', verifiedById: adminUser.id, verifiedAt: new Date() } });
    await verify();
    const a = await patch('W01', { amount: 20000 }, admin).expect(200);
    expect(a.body.data.record).toBe('verified');
    await verify();
    const f = await patch('W01', { amount: 21000 }).expect(200);
    expect(f.body.data.record).toBe('entered');
    expect(f.body.data.verifiedBy).toBeNull();
    const rows = await auditRows(w.id);
    expect(rows.at(-1)?.changes).toEqual({ amount: { from: 20000, to: 21000 }, record: { from: 'verified', to: 'entered' } });
  });
});
