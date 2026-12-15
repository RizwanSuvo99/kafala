import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { FakeClock } from '../src/common/clock.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('Dashboard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  let finance: string;
  let viewer: string;
  const clock = new FakeClock(new Date('2026-12-14T09:00:00Z'));
  const api = () => request(app.getHttpServer());
  const get = (t = admin, qs = '') => api().get(`/api/v1/dashboard${qs}`).set({ Authorization: `Bearer ${t}` });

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
    await prisma.$executeRawUnsafe('ALTER SEQUENCE "public"."payment_code_seq" RESTART WITH 1');
    await prisma.auditLog.deleteMany();
    await seedSample(prisma, { today: '2026-12-14' });
  });

  it('reports the sample figures', async () => {
    const d = (await get().expect(200)).body.data;
    expect(d.totals).toMatchObject({ amount: 644500, paid: 246000, remaining: 398500, monthly: 90000, withBalance: 15 });
    expect(d.headcount).toEqual({
      total: 20,
      byNationality: { BD: 8, PK: 6, IN: 6 },
      activeEmployment: 13,
      pendingTransfers: 5,
      completedTransfers: 8,
    });
    expect(Object.keys(d.byKafalaStatus).sort()).toEqual(['Active', 'Completed', 'Expired', 'Pending']);
    expect(d.byKafalaStatus.Pending).toBe(5);
    expect(d.byKafalaStatus.Completed).toBe(8);
    expect(d.progress.map((p: { key: string }) => p.key)).toEqual(['all', 'BD', 'PK', 'IN']);
    expect(d.progress[0]).toMatchObject({ amount: 644500, paid: 246000, remaining: 398500, pct: 38 });
    expect(d.hasSampleData).toBe(true);
  });

  it('lists iqama alerts in date order', async () => {
    const d = (await get().expect(200)).body.data;
    expect(d.iqamaAlerts.map((a: { code: string }) => a.code)).toEqual(['W14', 'W07', 'W05', 'W20', 'W03', 'W13', 'W10', 'W18', 'W02']);
    expect(d.iqamaAlerts.slice(0, 3).every((a: { iqamaStatus: string }) => a.iqamaStatus === 'Expired')).toBe(true);
    expect(d.iqamaAlerts.slice(3).every((a: { iqamaStatus: string }) => a.iqamaStatus === 'Expiring soon')).toBe(true);
  });

  it('projects six months after the current month and records the range', async () => {
    const d = (await get().expect(200)).body.data;
    const proj = d.monthly.filter((m: { projected: boolean }) => m.projected);
    expect(proj.map((m: { value: number }) => m.value)).toEqual([90000, 87500, 81000, 63000, 40000, 22000]);
    expect(proj.map((m: { month: string }) => m.month)).toEqual(['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']);
    const rec = d.monthly.filter((m: { projected: boolean }) => !m.projected);
    expect(rec.map((m: { month: string }) => m.month)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  });

  it('voiding a payment changes paid and paidInPeriod', async () => {
    const before = (await get(admin, '?from=2024-01-01&to=2026-12-14').expect(200)).body.data;
    const p = await prisma.payment.findFirstOrThrow({ where: { voidedAt: null } });
    await prisma.payment.update({ where: { id: p.id }, data: { voidedAt: new Date() } });
    const after = (await get(admin, '?from=2024-01-01&to=2026-12-14').expect(200)).body.data;
    expect(after.totals.paid).toBeCloseTo(before.totals.paid - p.amount.toNumber(), 2);
    expect(after.totals.paidInPeriod).toBeCloseTo(before.totals.paidInPeriod - p.amount.toNumber(), 2);
  });

  it('excludes archived workers', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } });
    await prisma.worker.update({ where: { id: w.id }, data: { archivedAt: new Date() } });
    const d = (await get().expect(200)).body.data;
    expect(d.headcount.total).toBe(19);
    expect(d.totals.amount).toBe(644500 - w.amount.toNumber());
  });

  it('scopes recent activity by role', async () => {
    await prisma.auditLog.createMany({
      data: [
        { action: 'worker.updated', entityType: 'worker', entityId: 'x', summary: 'w' },
        { action: 'payment.created', entityType: 'payment', entityId: 'y', summary: 'p' },
        { action: 'auth.login', entityType: 'user', entityId: 'z', summary: 'a' },
      ],
    });
    const actions = async (t: string) =>
      (await get(t).expect(200)).body.data.recentActivity.map((r: { action: string }) => r.action);
    expect(await actions(hr)).toEqual(['worker.updated']);
    expect(await actions(finance)).toEqual(['payment.created']);
    expect((await actions(viewer)).includes('auth.login')).toBe(false);
    expect((await actions(admin)).includes('auth.login')).toBe(true);
    const row = (await get(hr).expect(200)).body.data.recentActivity[0];
    expect(row).toMatchObject({ actor: null, entityType: 'worker', summary: 'w' });
  });

  it('rejects bad ranges', async () => {
    const r = await get(admin, '?from=2026-12-14&to=2026-12-01').expect(400);
    expect(r.body.error.fields.to).toBeDefined();
    const big = await get(admin, '?from=2020-01-01&to=2026-12-01').expect(400);
    expect(big.body.error.fields.from).toBe('Choose a range of 36 months or less.');
  });
});
