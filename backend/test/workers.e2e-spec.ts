import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';
import { todayIn } from '../src/common/dates.js';
import { PrismaService } from '../src/database/prisma.service.js';

const validBody = (over: Record<string, unknown> = {}) => ({
  name: 'New Worker',
  nationality: 'BD',
  age: 30,
  gender: 'Male',
  passport: 'ab1234567',
  iqama: '2111111111',
  iqamaExpiry: '2027-06-01',
  mobile: '+966 50 123 4567',
  location: 'Riyadh',
  homeAddress: 'Somewhere, Dhaka',
  employer: 'Sample Employer',
  jobTitle: 'Welder',
  employmentStatus: 'Active',
  kafalaStatus: 'Active',
  contractStart: '2026-01-01',
  contractExpiry: '2027-01-01',
  ...over,
});

describe('Workers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  let viewer: string;
  let finance: string;
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const get = (p: string, t = admin) => api().get(`/api/v1${p}`).set(auth(t));

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
    prisma = app.get(PrismaService);
    admin = (await loginAs(app, 'admin')).token;
    hr = (await loginAs(app, 'hr')).token;
    viewer = (await loginAs(app, 'viewer')).token;
    finance = (await loginAs(app, 'finance')).token;
  });
  afterAll(async () => {
    await app.close();
  });
  async function reseed() {
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE');
    await prisma.$executeRawUnsafe('ALTER SEQUENCE "public"."worker_code_seq" RESTART WITH 1');
    await seedSample(prisma, { today: '2026-12-15' });
  }
  beforeEach(reseed);

  it('paginates the sample list', async () => {
    const res = await get('/workers?pageSize=5').expect(200);
    expect(res.body.meta).toEqual({ page: 1, pageSize: 5, total: 20, sort: null });
    expect(res.body.data).toHaveLength(5);
    expect(res.body.data.map((w: { code: string }) => w.code)).toEqual(['W01', 'W02', 'W03', 'W04', 'W05']);
    expect(Math.ceil(res.body.meta.total / res.body.meta.pageSize)).toBe(4);
    const last = await get('/workers?pageSize=5&page=4').expect(200);
    expect(last.body.data.map((w: { code: string }) => w.code)).toEqual(['W16', 'W17', 'W18', 'W19', 'W20']);
  });

  it('returns the documented worker shape; list plans omit the schedule', async () => {
    const list = await get('/workers?q=W01').expect(200);
    const w = list.body.data[0];
    expect(w).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        code: 'W01',
        nationality: 'BD',
        gender: 'Male',
        kafalaStatus: 'Completed',
        record: 'sample',
        iqamaExpiry: '2027-08-14',
        amount: 30000,
        verifiedAt: null,
        verifiedBy: null,
        archivedAt: null,
        photoUrl: null,
        iqamaStatus: expect.stringMatching(/^(Valid|Expiring soon|Expired)$/),
      }),
    );
    expect(w.plan.schedule).toBeUndefined();
    expect(w.plan.remaining).toBeDefined();
    const one = await get('/workers/W01').expect(200);
    expect(one.body.data.plan.schedule.length).toBeGreaterThan(0);
    const byId = await get(`/workers/${w.id}`).expect(200);
    expect(byId.body.data.code).toBe('W01');
    await get('/workers/W99').expect(404);
  });

  it('searches by name, code, iqama and passport', async () => {
    const codes = async (q: string) =>
      (await get(`/workers?q=${encodeURIComponent(q)}`).expect(200)).body.data.map((w: { code: string }) => w.code);
    expect(await codes('Rafiqul')).toEqual(['W01']);
    expect(await codes('W01')).toEqual(['W01']);
    expect(await codes('w01')).toEqual(['W01']);
    expect(await codes('2000000003')).toEqual(['W03']);
    expect(await codes('xbd03')).toEqual(['W03']);
    expect(await codes('%')).toEqual([]);
  });

  it('combines filters', async () => {
    const res = await get('/workers?nationality=PK&kafalaStatus=Completed').expect(200);
    expect(res.body.data.map((w: { code: string }) => w.code)).toEqual(['W11']);
    const res2 = await get('/workers?nationality=BD&employmentStatus=Active&kafalaStatus=Active').expect(200);
    expect(res2.body.data.map((w: { code: string }) => w.code)).toEqual(['W03', 'W05']);
  });

  it('filters by iqamaStatus in SQL (pagination stays right)', async () => {
    // Today is real "now" for the API; pin each worker explicitly instead of relying on the sample dates.
    const today = todayIn(process.env.APP_TIMEZONE ?? 'Asia/Riyadh');
    const shift = (n: number) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
    await prisma.worker.update({ where: { code: 'W01' }, data: { iqamaExpiry: new Date(shift(-1)) } });
    await prisma.worker.update({ where: { code: 'W02' }, data: { iqamaExpiry: new Date(shift(0)) } });
    await prisma.worker.update({ where: { code: 'W03' }, data: { iqamaExpiry: new Date(shift(90)) } });
    await prisma.worker.update({ where: { code: 'W04' }, data: { iqamaExpiry: new Date(shift(91)) } });
    const q = async (s: string, extra = '') =>
      (await get(`/workers?iqamaStatus=${s}&pageSize=100${extra}`).expect(200)).body;
    const expired = await q('Expired');
    expect(expired.data.map((w: { code: string }) => w.code)).toContain('W01');
    expect(expired.data.map((w: { code: string }) => w.code)).not.toContain('W02');
    expect(expired.data.every((w: { iqamaStatus: string }) => w.iqamaStatus === 'Expired')).toBe(true);
    const soon = (await q('Expiring soon')).data.map((w: { code: string }) => w.code);
    expect(soon).toEqual(expect.arrayContaining(['W02', 'W03']));
    expect(soon).not.toContain('W04');
    const valid = await q('Valid');
    expect(valid.data.map((w: { code: string }) => w.code)).toContain('W04');
    const paged = await get('/workers?iqamaStatus=Valid&pageSize=2').expect(200);
    expect(paged.body.meta.total).toBe(valid.meta.total);
    expect(paged.body.data).toHaveLength(2);
  });

  it('sorts by remaining, and rejects unknown sorts', async () => {
    const res = await get('/workers?sort=-remaining&pageSize=100').expect(200);
    const rem = res.body.data.map((w: { plan: { remaining: number } }) => w.plan.remaining);
    expect(rem).toEqual([...rem].sort((a, b) => b - a));
    const asc = await get('/workers?sort=remaining&pageSize=100').expect(200);
    const rem2 = asc.body.data.map((w: { plan: { remaining: number } }) => w.plan.remaining);
    expect(rem2).toEqual([...rem2].sort((a, b) => a - b));
    expect(res.body.meta.sort).toBe('-remaining');
    const byAmount = await get('/workers?sort=-amount&pageSize=1').expect(200);
    expect(byAmount.body.data[0].code).toBe('W11');
    await get('/workers?sort=password').expect(400);
  });

  it('creates as HR without an amount; amount needs workers:update-amount', async () => {
    const ok = await api().post('/api/v1/workers').set(auth(hr)).send(validBody()).expect(201);
    expect(ok.body.data).toEqual(
      expect.objectContaining({ code: 'W21', passport: 'AB1234567', mobile: '+966501234567', amount: 0, record: 'entered' }),
    );
    const bad = await api().post('/api/v1/workers').set(auth(hr)).send(validBody({ iqama: '2111111112', passport: 'ZZ1234567', amount: 100 })).expect(403);
    expect(bad.body.error.fields.amount).toBeDefined();
    await api().post('/api/v1/workers').set(auth(hr)).send(validBody({ iqama: '2111111112', passport: 'ZZ1234567', record: 'verified' })).expect(403);
    const f = await api().post('/api/v1/workers').set(auth(admin)).send(validBody({ iqama: '2111111113', passport: 'ZZ1234568', amount: 5000.5, record: 'verified' })).expect(201);
    expect(f.body.data.amount).toBe(5000.5);
    expect(f.body.data.record).toBe('verified');
    expect(f.body.data.verifiedBy).toEqual({ id: expect.any(String), fullName: 'Test admin' });
    expect(finance).toBeTruthy();
  });

  it('validates with the frontend messages', async () => {
    const res = await api()
      .post('/api/v1/workers')
      .set(auth(admin))
      .send(validBody({ name: '', age: 17, passport: 'abc', iqama: '1234', mobile: '0501', iqamaExpiry: 'x', amount: '-5' }))
      .expect(400);
    expect(res.body.error.fields).toEqual({
      name: 'This field is required.',
      age: 'Enter an age from 18 to 65.',
      passport: 'Use 6 to 12 letters and digits.',
      iqama: 'An Iqama number has 10 digits and starts with 2.',
      mobile: 'Use the format +966 5X XXX XXXX.',
      iqamaExpiry: 'Enter a date.',
      amount: 'Enter an amount of 0 or more, with up to 2 decimals.',
    });
    const x = await api().post('/api/v1/workers').set(auth(admin)).send(validBody({ contractExpiry: '2025-01-01' })).expect(400);
    expect(x.body.error.fields).toEqual({ contractExpiry: 'Expiry must be after the start date.' });
    const c = await api().post('/api/v1/workers').set(auth(admin)).send(validBody({ kafalaStatus: 'Completed' })).expect(400);
    expect(c.body.error.fields.transferDate).toBe('Enter the date of the completed transfer.');
    const big = await api().post('/api/v1/workers').set(auth(admin)).send(validBody({ amount: 10000001 })).expect(400);
    expect(big.body.error.fields.amount).toBe('Amount is too large.');
  });

  it('rejects duplicate iqama / passport with 409 field errors', async () => {
    const dup = await api().post('/api/v1/workers').set(auth(hr)).send(validBody({ iqama: '2000000003' })).expect(409);
    expect(dup.body.error.fields.iqama).toBe('Another worker already has this Iqama number.');
    const dp = await api().post('/api/v1/workers').set(auth(hr)).send(validBody({ passport: 'xbd030000' })).expect(409);
    expect(dp.body.error.fields.passport).toBe('Another worker already has this passport number.');
  });

  it('never reuses a code after archiving', async () => {
    const a = await api().post('/api/v1/workers').set(auth(admin)).send(validBody()).expect(201);
    expect(a.body.data.code).toBe('W21');
    await api().post(`/api/v1/workers/${a.body.data.id}/archive`).set(auth(admin)).expect(200);
    const b = await api().post('/api/v1/workers').set(auth(admin)).send(validBody()).expect(201);
    expect(b.body.data.code).toBe('W22');
  });

  it('HR edit of a verified worker reverts the record to entered; admin edit keeps it', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W02' } });
    const adminUser = await prisma.user.findFirstOrThrow({ where: { email: 'admin@test.local' } });
    await prisma.worker.update({ where: { id: w.id }, data: { recordStatus: 'verified', verifiedAt: new Date(), verifiedById: adminUser.id } });
    const a = await api().patch(`/api/v1/workers/${w.id}`).set(auth(admin)).send({ location: 'Jeddah' }).expect(200);
    expect(a.body.data.record).toBe('verified');
    const h = await api().patch(`/api/v1/workers/${w.id}`).set(auth(hr)).send({ jobTitle: 'Senior welder' }).expect(200);
    expect(h.body.data.record).toBe('entered');
    expect(h.body.data.verifiedAt).toBeNull();
    expect(h.body.data.verifiedBy).toBeNull();
    expect(h.body.data.jobTitle).toBe('Senior welder');
  });

  it('PATCH enforces amount/record permissions, audits kafalaStatus, guards amount vs paid', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W03' } });
    const p = (t: string, body: object) => api().patch(`/api/v1/workers/${w.id}`).set(auth(t)).send(body);
    expect((await p(hr, { amount: 99999 }).expect(403)).body.error.fields.amount).toBeDefined();
    await p(hr, { amount: Number(w.amount) }).expect(200); // unchanged value is not a change
    await p(hr, { record: 'verified' }).expect(403);
    await p(finance, { jobTitle: 'x' }).expect(403);
    await p(finance, { amount: 50000 }).expect(403); // finance lacks workers:update
    const low = await p(admin, { amount: 100 }).expect(400);
    expect(low.body.error.fields.amount).toMatch(/already paid/);
    await p(admin, { amount: 50000, kafalaStatus: 'Completed', transferDate: '2026-12-01' }).expect(200);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'worker.updated', entityId: w.id }, orderBy: { id: 'desc' } });
    expect((row.changes as Record<string, unknown>).kafalaStatus).toEqual({ from: 'Active', to: 'Completed' });
    await p(admin, { iqama: '2000000004' }).expect(409);
    await api().patch('/api/v1/workers/00000000-0000-0000-0000-000000000000').set(auth(admin)).send({ age: 40 }).expect(404);
  });

  it('archive hides from HR; admin sees with archived=true; restore works; PATCH on archived is 409', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W05' } });
    await api().post(`/api/v1/workers/${w.id}/archive`).set(auth(hr)).expect(403);
    const arch = await api().post(`/api/v1/workers/${w.id}/archive`).set(auth(admin)).expect(200);
    expect(arch.body.data.archivedAt).toEqual(expect.any(String));
    await api().post(`/api/v1/workers/${w.id}/archive`).set(auth(admin)).expect(409);
    expect((await get('/workers?q=W05', hr)).body.meta.total).toBe(0);
    expect((await get('/workers?q=W05', admin)).body.meta.total).toBe(0);
    expect((await get('/workers?q=W05&archived=true', admin)).body.data.map((x: { code: string }) => x.code)).toEqual(['W05']);
    await get('/workers?archived=true', hr).expect(403);
    await get('/workers/W05', hr).expect(404);
    await get('/workers/W05', admin).expect(200);
    const patch = await api().patch(`/api/v1/workers/${w.id}`).set(auth(admin)).send({ age: 40 }).expect(409);
    expect(patch.body.error.message).toBe('Restore this worker before editing.');
    await api().post(`/api/v1/workers/${w.id}/restore`).set(auth(hr)).expect(403);
    const rest = await api().post(`/api/v1/workers/${w.id}/restore`).set(auth(admin)).expect(200);
    expect(rest.body.data.archivedAt).toBeNull();
    await api().post(`/api/v1/workers/${w.id}/restore`).set(auth(admin)).expect(409);
    expect((await get('/workers?q=W05', hr)).body.meta.total).toBe(1);
  });

  it('restore conflicts when the iqama was reused', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W03' } });
    await api().post(`/api/v1/workers/${w.id}/archive`).set(auth(admin)).expect(200);
    await api().post('/api/v1/workers').set(auth(hr)).send(validBody({ iqama: w.iqama })).expect(201);
    const res = await api().post(`/api/v1/workers/${w.id}/restore`).set(auth(admin)).expect(409);
    expect(res.body.error.fields.iqama).toBe('Another worker already has this Iqama number.');
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: w.id } })).archivedAt).not.toBeNull();
  });

  it('PATCH rejects null on required fields; nullable fields can be cleared', async () => {
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W03' } });
    const p = (body: object) => api().patch(`/api/v1/workers/${w.id}`).set(auth(admin)).send(body);
    expect((await p({ name: null }).expect(400)).body.error.fields.name).toBe('This field is required.');
    expect((await p({ amount: null }).expect(400)).body.error.fields.amount).toBeDefined();
    expect((await p({ contractStart: null, gender: null }).expect(400)).body.error.fields).toEqual({
      contractStart: 'This field is required.',
      gender: 'This field is required.',
    });
    const after = await prisma.worker.findUniqueOrThrow({ where: { id: w.id } });
    expect(after.amount.toString()).toBe(w.amount.toString());
    expect(after.name).toBe(w.name);
    const cleared = await p({ homeEmployer: null, previousEmployer: '' }).expect(200);
    expect(cleared.body.data.homeEmployer).toBeNull();
    expect(cleared.body.data.previousEmployer).toBeNull();
  });

  it('activity hides audit details without audit:read', async () => {
    await api().patch('/api/v1/workers/W01').set(auth(admin)).send({ location: 'Jeddah' }).expect(200);
    const v = (await get('/workers/W01/activity', viewer).expect(200)).body.data.audit;
    expect(v.length).toBeGreaterThan(0);
    for (const r of v) {
      expect(Object.keys(r).sort()).toEqual(['action', 'actor', 'at', 'id', 'summary']);
      if (r.actor) expect(Object.keys(r.actor)).toEqual(['fullName']);
    }
    const a = (await get('/workers/W01/activity', admin).expect(200)).body.data.audit;
    expect(a[0]).toHaveProperty('changes');
    expect(a[0].actor).toHaveProperty('id');
  });

  it('lowercase nationality filter works; unknown nationality on create is a field error', async () => {
    expect((await get('/workers?nationality=pk').expect(200)).body.meta.total).toBe(6);
    const r = await api().post('/api/v1/workers').set(auth(admin)).send(validBody({ nationality: 'ZZ' })).expect(400);
    expect(r.body.error.fields.nationality).toBeDefined();
  });

  it('viewer can read but gets 403 on writes', async () => {
    await get('/workers', viewer).expect(200);
    const w = await prisma.worker.findUniqueOrThrow({ where: { code: 'W01' } });
    await api().post('/api/v1/workers').set(auth(viewer)).send(validBody()).expect(403);
    await api().patch(`/api/v1/workers/${w.id}`).set(auth(viewer)).send({ age: 40 }).expect(403);
    await api().post(`/api/v1/workers/${w.id}/archive`).set(auth(viewer)).expect(403);
    await api().get('/api/v1/workers').expect(401);
  });

  it('every write creates an audit row; activity feed includes payments and expenses', async () => {
    const before = await prisma.auditLog.count();
    const c = await api().post('/api/v1/workers').set(auth(hr)).send(validBody()).expect(201);
    const id = c.body.data.id as string;
    await api().patch(`/api/v1/workers/${id}`).set(auth(hr)).send({ location: 'Dammam' }).expect(200);
    await api().post(`/api/v1/workers/${id}/archive`).set(auth(admin)).expect(200);
    await api().post(`/api/v1/workers/${id}/restore`).set(auth(admin)).expect(200);
    const rows = await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { id: 'asc' } });
    expect(rows.map((r) => r.action)).toEqual(['worker.created', 'worker.updated', 'worker.archived', 'worker.restored']);
    expect(await prisma.auditLog.count()).toBe(before + 4);
    expect(rows[1].actorId).not.toBeNull();

    const act = await get('/workers/W01/activity').expect(200);
    expect(act.body.data.payments.length).toBe(2);
    expect(Array.isArray(act.body.data.audit)).toBe(true);
    expect(Array.isArray(act.body.data.expenses)).toBe(true);
    const mine = await get(`/workers/${id}/activity`).expect(200);
    expect(mine.body.data.audit.map((r: { action: string }) => r.action)).toContain('worker.created');
    await get('/workers/W01/activity', viewer).expect(200);
  });
});
