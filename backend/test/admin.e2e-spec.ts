import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { FakeClock } from '../src/common/clock.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('Admin backup, import and sample reset (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  const clock = new FakeClock(new Date('2026-12-14T21:30:00Z')); // 2026-12-15 00:30 in Riyadh
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const backup = (t = admin) => api().get('/api/v1/admin/backup').set(auth(t));
  const importJson = (body: unknown, t = admin) => api().post('/api/v1/admin/import').set(auth(t)).send(body as object);
  const totals = async () => (await api().get('/api/v1/dashboard').set(auth(admin)).expect(200)).body.data.totals;
  const counts = async () => ({
    workers: await prisma.worker.count(),
    payments: await prisma.payment.count(),
    expenses: await prisma.expense.count(),
  });

  /** Empties the business tables and code sequences (users, roles and audit stay). */
  const wipe = async () => {
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers", "public"."worker_photos", "public"."payments", "public"."expenses" CASCADE');
    for (const seq of ['worker_code_seq', 'payment_code_seq', 'expense_code_seq']) {
      await prisma.$executeRawUnsafe(`ALTER SEQUENCE "public"."${seq}" RESTART WITH 1`);
    }
  };

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp({ clock });
    prisma = app.get(PrismaService);
    admin = (await loginAs(app, 'admin')).token;
    hr = (await loginAs(app, 'hr')).token;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    vi.restoreAllMocks();
    await wipe();
    await prisma.auditLog.deleteMany();
  });

  it('HR gets 403 on all three routes', async () => {
    await backup(hr).expect(403);
    await importJson(fixture('v1-sample.json'), hr).expect(403);
    await api().post('/api/v1/admin/sample-reset').set(auth(hr)).expect(403);
    expect(await counts()).toEqual({ workers: 0, payments: 0, expenses: 0 });
  });

  it('imports the v1 browser backup (seed() serialised): 20 workers, paid 246000', async () => {
    const res = await importJson(fixture('v1-sample.json')).expect(201);
    expect(res.body).toEqual({ data: { workers: 20, payments: 41, expenses: 5 } });
    expect((await totals()).paid).toBe(246000);
    const w01 = await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } });
    expect(w01).toMatchObject({ name: 'Rafiqul Sample', recordStatus: 'sample', homeEmployer: 'Sample Home Employer (Dhaka)', archivedAt: null });
    // Worker codes are kept; the sequence continues after the highest imported one.
    const next = await prisma.$queryRaw<{ code: string }[]>`SELECT next_code('W', 'worker_code_seq', 2) AS code`;
    expect(next[0].code).toBe('W21');
    // Payments/expenses get current-format codes; non-empty notes are kept as they are.
    const p = await prisma.payment.findFirstOrThrow({ where: { reference: 'SAMPLE-W01-1' } });
    expect(p.code).toMatch(/^P\d{6}$/);
    expect(p.note).toBe('Sample entry');
    const audit = await prisma.auditLog.findMany({ where: { action: 'admin.import' } });
    expect(audit).toHaveLength(1);
    expect(audit[0].changes).toMatchObject({ version: 1, workers: 20, payments: 41, expenses: 5 });
  });

  it('keeps the old v1 id in an empty note', async () => {
    const v1 = fixture('v1-sample.json');
    v1.payments[0].note = '';
    v1.expenses[0].note = '';
    await importJson(v1).expect(201);
    expect((await prisma.payment.findFirstOrThrow({ where: { reference: 'SAMPLE-W01-1' } })).note).toBe('v1 id: P-W01-1');
    expect((await prisma.expense.findFirstOrThrow({ where: { note: 'v1 id: X1' } })).amount.toNumber()).toBe(1000);
  });

  it('returns 409 when any business row exists (even archived)', async () => {
    await seedSample(prisma, { today: '2026-12-15' });
    await prisma.worker.updateMany({ data: { archivedAt: new Date() } });
    const res = await importJson(fixture('v1-sample.json')).expect(409);
    expect(res.body.error.message).toBe('Import is only possible while the database is empty.');
    expect(await prisma.auditLog.count({ where: { action: 'admin.import' } })).toBe(0);
  });

  it('rejects v1-bad.json as a whole with every problem listed and writes nothing', async () => {
    const res = await importJson(fixture('v1-bad.json')).expect(422);
    expect(res.body.error).toMatchObject({ code: 'IMPORT_INVALID', message: 'The file was not imported.' });
    const problems = res.body.error.problems as { path: string; message: string }[];
    expect(problems).toEqual(
      expect.arrayContaining([
        { path: 'payments[0].date', message: 'Enter a date.' },
        { path: 'workers[2].photo', message: 'Upload a JPEG, PNG or WebP image.' },
      ]),
    );
    expect(problems).toHaveLength(2);
    expect(await counts()).toEqual({ workers: 0, payments: 0, expenses: 0 });
    expect(await prisma.auditLog.count({ where: { action: 'admin.import' } })).toBe(0);
  });

  it('validates every record with the DTO rules, balances, future dates and photo bytes', async () => {
    const v1 = fixture('v1-sample.json');
    v1.workers[3].iqama = '123';
    v1.workers[4].passport = v1.workers[5].passport;
    v1.workers[6].photo = `data:image/jpeg;base64,${PNG_1X1}`; // declared JPEG, bytes are PNG
    v1.payments.push({ id: 'P-x', workerId: 'W03', date: '2026-12-10', amount: 40000, method: 'Cash', reference: '', note: '' });
    v1.payments.push({ id: 'P-y', workerId: 'W99', date: '2026-12-16', amount: 10, method: 'Card', reference: '', note: '' });
    v1.expenses[0].category = 'Food';
    const res = await importJson(v1).expect(422);
    const problems = res.body.error.problems as { path: string; message: string }[];
    expect(problems).toEqual(
      expect.arrayContaining([
        { path: 'workers[3].iqama', message: 'An Iqama number has 10 digits and starts with 2.' },
        { path: 'workers[5].passport', message: 'Another worker already has this passport number.' },
        { path: 'workers[6].photo', message: 'Upload a JPEG, PNG or WebP image.' },
        { path: 'payments[41].amount', message: 'Amount exceeds the remaining balance of SAR 39000.' },
        { path: 'payments[42].workerId', message: 'Choose a worker.' },
        { path: 'payments[42].date', message: 'A recorded payment cannot be dated in the future.' },
        { path: 'payments[42].method', message: 'This field is required.' },
        { path: 'expenses[0].category', message: 'This field is required.' },
      ]),
    );
    expect(await counts()).toEqual({ workers: 0, payments: 0, expenses: 0 });
  });

  it('accepts a body above the default limit on /admin/import only; rejects an oversized photo', async () => {
    const v1 = fixture('v1-sample.json');
    v1.workers[0].photo = `data:image/png;base64,${Buffer.concat([Buffer.from(PNG_1X1, 'base64'), Buffer.alloc(200 * 1024)]).toString('base64')}`;
    const res = await importJson(v1).expect(422);
    expect(res.body.error.problems).toEqual([{ path: 'workers[0].photo', message: 'The photo is too large.' }]);
    // Elsewhere the default JSON limit still applies.
    await api().post('/api/v1/expenses').set(auth(admin)).send({ note: 'x'.repeat(300 * 1024) }).expect(413);
  });

  it('rejects huge or non-canonical codes without touching the sequences', async () => {
    const seqBefore = await prisma.$queryRaw<{ v: string }[]>`SELECT last_value::text AS v FROM worker_code_seq`;
    const v1 = fixture('v1-sample.json');
    v1.workers[0].id = 'W9223372036854775807';
    v1.workers[1].id = 'W002'; // not canonical (W02)
    v1.workers[3].id = 'W03'; // same number as workers[2]
    const v2 = { ...fixture('v2-sample.json') };
    v2.payments[0].code = 'P9223372036854775807';
    v2.expenses[0].code = 'X1';
    const r1 = await importJson(v1).expect(422);
    expect(r1.body.error.problems).toEqual(
      expect.arrayContaining([
        { path: 'workers[0].id', message: 'Use a worker code like W01.' },
        { path: 'workers[1].id', message: 'Use a worker code like W01.' },
        { path: 'workers[3].id', message: 'This code appears more than once in the file.' },
      ]),
    );
    const r2 = await importJson(v2).expect(422);
    expect(r2.body.error.problems).toEqual([
      { path: 'payments[0].code', message: 'Use a payment code like P000001.' },
      { path: 'expenses[0].code', message: 'Use an expense code like X000001.' },
    ]);
    expect(await prisma.$queryRaw<{ v: string }[]>`SELECT last_value::text AS v FROM worker_code_seq`).toEqual(seqBefore);
    expect(await counts()).toEqual({ workers: 0, payments: 0, expenses: 0 });
  });

  it('reports objects / arrays in scalar fields as problems (422, not 500)', async () => {
    const v1 = fixture('v1-sample.json');
    v1.workers[0].name = ['a', ['b']];
    v1.workers[1].age = { $gt: 1 };
    v1.payments[0].amount = [6000];
    v1.payments[1].voidedAt = null;
    const res = await importJson(v1).expect(422);
    expect(res.body.error.problems).toEqual([
      { path: 'workers[0].name', message: 'Enter a single value.' },
      { path: 'workers[1].age', message: 'Enter a single value.' },
      { path: 'payments[0].amount', message: 'Enter a single value.' },
    ]);
  });

  it('answers 401 before reading the body when there is no valid token', async () => {
    // Invalid JSON: if the body were parsed first this would be a 400.
    const raw = (t?: string) => {
      const r = api().post('/api/v1/admin/import').set('Content-Type', 'application/json');
      return t ? r.set(auth(t)) : r;
    };
    const noToken = await raw().send('{not json').expect(401);
    expect(noToken.body.error).toEqual({ status: 401, code: 'UNAUTHORIZED', message: 'Your session has ended. Please sign in again.' });
    await raw('not-a-jwt').send('{not json').expect(401);
    const big = JSON.stringify({ version: 1, workers: [], payments: [], expenses: [], pad: 'x'.repeat(5 * 1024 * 1024) });
    await raw().send(big).expect(401);
    // With a valid token the body is parsed (and the bad JSON reported).
    await raw(admin).send('{not json').expect(400);
  });

  it('rejects an unknown version', async () => {
    const res = await importJson({ version: 3, workers: [], payments: [], expenses: [] }).expect(422);
    expect(res.body.error.problems).toEqual([{ path: 'version', message: 'This is not a supported backup file.' }]);
  });

  it('backup -> empty database -> import v2 gives identical data, counts and totals', async () => {
    await seedSample(prisma, { today: '2026-12-15' });
    const w20 = await prisma.worker.findUniqueOrThrow({ where: { code: 'W20' } });
    await prisma.worker.update({ where: { id: w20.id }, data: { archivedAt: new Date('2026-12-01T10:00:00Z') } });
    const w01 = await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } });
    await prisma.workerPhoto.create({ data: { workerId: w01.id, mime: 'image/png', data: new Uint8Array(Buffer.from(PNG_1X1, 'base64')) } });
    await prisma.payment.update({ where: { code: 'P000001' }, data: { voidedAt: new Date('2026-12-02T08:00:00Z'), voidReason: 'Duplicate entry' } });
    await prisma.expense.update({ where: { code: 'X000002' }, data: { deletedAt: new Date('2026-12-03T08:00:00Z') } });
    const beforeTotals = await totals();

    const res = await backup().expect(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="backup-2026-12-15.json"');
    expect(res.headers['cache-control']).toBe('no-store');
    const file = JSON.parse(res.text);
    expect(file).toMatchObject({ version: 2, company: { name: expect.any(String) }, settings: { installmentAmount: 6000, iqamaAlertDays: 90 } });
    expect(file.workers).toHaveLength(20);
    expect(file.payments).toHaveLength(41);
    expect(file.expenses).toHaveLength(5);
    expect(file.workers[0].photo).toBe(`data:image/png;base64,${PNG_1X1}`);
    expect(file.workers[19].archivedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(file.payments[0]).toMatchObject({ code: 'P000001', workerId: 'W01', voidReason: 'Duplicate entry' });
    expect(file.expenses[1].deletedAt).toBe('2026-12-03T08:00:00.000Z');
    expect(res.text).not.toMatch(/password|@test\.local|token/i);
    expect(await prisma.auditLog.count({ where: { action: 'admin.backup' } })).toBe(1);

    await wipe();
    const imported = await importJson(file).expect(201);
    expect(imported.body.data).toEqual({ workers: 20, payments: 41, expenses: 5 });
    expect(await totals()).toEqual(beforeTotals);
    const again = JSON.parse((await backup().expect(200)).text);
    expect({ ...again, exportedAt: null }).toEqual({ ...file, exportedAt: null });
  });

  it('imports the v2 fixture with archived, voided and deleted rows', async () => {
    const res = await importJson(fixture('v2-sample.json')).expect(201);
    expect(res.body.data).toEqual({ workers: 3, payments: 3, expenses: 2 });
    expect(await prisma.worker.count({ where: { archivedAt: { not: null } } })).toBe(1);
    expect(await prisma.payment.count({ where: { voidedAt: { not: null } } })).toBe(1);
    expect(await prisma.expense.count({ where: { deletedAt: { not: null } } })).toBe(1);
    expect(await prisma.workerPhoto.count()).toBe(1);
    expect((await prisma.companyProfile.findUniqueOrThrow({ where: { id: 1 } })).name).toBe('Sample Import Company (fictitious)');
    // Restore the default company row for the other tests.
    await prisma.companyProfile.update({ where: { id: 1 }, data: { name: 'ABDULBASIT MOHAMMED AL QASSEM Factory For Industry' } });
  });

  it('sample reset returns 403 when the flag is off', async () => {
    vi.spyOn(app.get(SettingsService), 'sampleResetEnabled').mockReturnValue(false);
    const res = await api().post('/api/v1/admin/sample-reset').set(auth(admin)).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(await counts()).toEqual({ workers: 0, payments: 0, expenses: 0 });
  });

  it('sample reset wipes business data, reloads the samples, keeps users and audits', async () => {
    await importJson(fixture('v2-sample.json')).expect(201);
    await prisma.companyProfile.update({ where: { id: 1 }, data: { name: 'ABDULBASIT MOHAMMED AL QASSEM Factory For Industry' } });
    const users = await prisma.user.count();
    const res = await api().post('/api/v1/admin/sample-reset').set(auth(admin)).expect(201);
    expect(res.body.data).toEqual({ workers: 20, payments: 41, expenses: 5 });
    expect(await counts()).toEqual({ workers: 20, payments: 41, expenses: 5 });
    expect(await prisma.user.count()).toBe(users);
    expect(await prisma.workerPhoto.count()).toBe(0);
    expect((await prisma.payment.findFirstOrThrow({ orderBy: { code: 'asc' } })).code).toBe('P000001');
    expect((await prisma.expense.findFirstOrThrow({ orderBy: { code: 'asc' } })).code).toBe('X000001');
    expect((await totals()).paid).toBe(246000);
    expect(await prisma.auditLog.count({ where: { action: 'admin.import' } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'admin.sample_reset' } })).toBe(1);
  });

  it('sample reset takes the workers lock first, so it waits for an in-flight payment instead of deadlocking (M1)', async () => {
    await seedSample(prisma, { today: '2026-12-15' });
    const w = await prisma.worker.findFirstOrThrow({ where: { code: 'W02' } });
    const adminId = (await prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.local' } })).id;
    let reset: Promise<request.Response> | undefined;
    // Same order as PaymentsService.create: lock the worker row, then write to payments.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM workers WHERE id = ${w.id}::uuid FOR UPDATE`;
        reset = api().post('/api/v1/admin/sample-reset').set(auth(admin)).then((r) => r);
        // Wait until the reset is blocked on the workers table (held by this transaction's row lock).
        for (let i = 0; ; i++) {
          const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%workers%' AND pid <> pg_backend_pid()`;
          if (n > 0) break;
          if (i > 200) throw new Error('sample reset never waited on the workers lock');
          await new Promise((r) => setTimeout(r, 25));
        }
        await tx.payment.create({
          data: { workerId: w.id, amount: 1, paidOn: new Date('2026-12-10T00:00:00Z'), method: 'Cash', createdById: adminId, updatedById: adminId },
        });
      },
      { timeout: 30_000 },
    );
    const res = await reset!;
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toEqual({ workers: 20, payments: 41, expenses: 5 });
  });
});
