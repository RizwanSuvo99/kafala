import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { FakeClock } from '../src/common/clock.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('Reports (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  let viewer: string;
  const clock = new FakeClock(new Date('2026-12-14T21:30:00Z')); // already 15 Dec in Riyadh
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const summary = (t = admin) => api().get('/api/v1/reports/summary').set(auth(t));
  const exportData = (qs = '', t = admin) => api().get(`/api/v1/reports/export-data${qs}`).set(auth(t));

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp({ clock });
    prisma = app.get(PrismaService);
    admin = (await loginAs(app, 'admin')).token;
    hr = (await loginAs(app, 'hr')).token;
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

  it('summarises per nationality in sort order and matches the dashboard', async () => {
    const rows = (await summary().expect(200)).body.data;
    expect(rows.map((r: { nationality: string }) => r.nationality)).toEqual(['BD', 'PK', 'IN']);
    expect(rows[0]).toEqual({ nationality: 'BD', workers: 8, amount: 213500, paid: 108000, remaining: 105500 });
    expect(rows[1].workers).toBe(6);
    expect(rows[2].workers).toBe(6);
    const sum = (k: string) => rows.reduce((s: number, r: Record<string, number>) => s + r[k], 0);
    const dash = (await api().get('/api/v1/dashboard').set(auth(admin)).expect(200)).body.data.totals;
    expect({ amount: sum('amount'), paid: sum('paid'), remaining: sum('remaining') }).toEqual({
      amount: dash.amount,
      paid: dash.paid,
      remaining: dash.remaining,
    });
  });

  it('ignores voided payments and archived workers, and lists empty nationalities', async () => {
    await prisma.worker.updateMany({ where: { nationalityCode: 'IN' }, data: { archivedAt: new Date() } });
    const rows = (await summary().expect(200)).body.data;
    expect(rows[2]).toEqual({ nationality: 'IN', workers: 0, amount: 0, paid: 0, remaining: 0 });
    const p = await prisma.payment.findFirstOrThrow({ where: { worker: { nationalityCode: 'BD' }, voidedAt: null } });
    await prisma.payment.update({ where: { id: p.id }, data: { voidedAt: new Date() } });
    const after = (await summary().expect(200)).body.data;
    expect(after[0].paid).toBe(108000 - p.amount.toNumber());
  });

  it('exports the selected nationality only', async () => {
    const d = (await exportData('?nationality=pk').expect(200)).body.data;
    expect(d.company).toEqual(expect.objectContaining({ name: expect.any(String), unifiedNumber: expect.any(String) }));
    expect(d.generatedOn).toBe('2026-12-15');
    expect(d.workers).toHaveLength(6);
    expect(d.workers.every((w: { nationality: string }) => w.nationality === 'PK')).toBe(true);
    expect(d.workers[0].plan.schedule).toBeDefined();
    const ids = new Set(d.workers.map((w: { id: string }) => w.id));
    expect(d.payments.length).toBeGreaterThan(0);
    expect(d.payments.every((p: { workerId: string; voidedAt: unknown }) => ids.has(p.workerId) && p.voidedAt === null)).toBe(true);
    expect(d.expenses.every((e: { workerId: string }) => ids.has(e.workerId))).toBe(true);
  });

  it('exports everything without a filter and rejects unknown nationalities', async () => {
    const d = (await exportData().expect(200)).body.data;
    expect(d.workers).toHaveLength(20);
    const bad = await exportData('?nationality=XX').expect(400);
    expect(bad.body.error.fields.nationality).toBe('Choose a nationality.');
  });

  it('allows viewer, admin and hr, and writes an audit row per export', async () => {
    await summary(viewer).expect(200);
    await exportData('?nationality=BD', viewer).expect(200);
    await exportData('', hr).expect(200);
    const rows = await prisma.auditLog.findMany({ where: { action: 'report.export' }, orderBy: { at: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0].summary).toContain('BD');
  });

  it('requires authentication', async () => {
    await api().get('/api/v1/reports/summary').expect(401);
    await api().get('/api/v1/reports/export-data').expect(401);
  });
});
