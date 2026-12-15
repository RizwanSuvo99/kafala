import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { loginAs, ensureUser, TEST_PASSWORD } from './helpers/auth.js';
import { createTestApp } from './helpers/app.js';
import { createTestPrisma, resetDb } from './helpers/db.js';
import { PrismaService } from '../src/database/prisma.service.js';

const LAST_ADMIN = 'At least one active administrator is required.';

function keys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keys(x, out));
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keys(x, out);
    }
  return out;
}

describe('Users (e2e)', () => {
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

  it('HR gets 403 on every /users route', async () => {
    const { token } = await loginAs(app, 'hr');
    const id = '00000000-0000-0000-0000-000000000000';
    for (const [m, p] of [
      ['get', '/users'],
      ['post', '/users'],
      ['patch', `/users/${id}`],
      ['patch', `/users/${id}/status`],
      ['post', `/users/${id}/reset-password-link`],
    ] as const) {
      const res = await api()[m](`/api/v1${p}`).set(auth(token)).send({});
      expect(res.status, `${m} ${p}`).toBe(403);
    }
  });

  it('lists users without hashes, supports q/role/status/sort', async () => {
    const { token } = await loginAs(app, 'admin');
    await ensureUser(app, 'viewer');
    const res = await api().get('/api/v1/users').set(auth(token)).expect(200);
    expect(res.body.meta.total).toBeGreaterThanOrEqual(3);
    expect(res.body.data[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        email: expect.any(String),
        fullName: expect.any(String),
        role: expect.any(String),
        status: expect.any(String),
        language: expect.any(String),
        createdAt: expect.any(String),
      }),
    );
    expect(keys(res.body).some((k) => /hash|^password$/i.test(k))).toBe(false);
    const f = await api()
      .get('/api/v1/users?role=viewer&status=ACTIVE&q=VIEWER&sort=-email')
      .set(auth(token))
      .expect(200);
    expect(f.body.data.map((u: { role: string }) => u.role)).toEqual(['viewer']);
    for (const w of ['%', '_', '\\'])
      expect((await api().get(`/api/v1/users?q=${encodeURIComponent(w)}`).set(auth(token)).expect(200)).body.meta.total).toBe(0);
    await api().get('/api/v1/users?sort=passwordHash').set(auth(token)).expect(400);
  });

  it('searches wildcards literally (a_b found by q=a_b, not by q=a%b)', async () => {
    const { token } = await loginAs(app, 'admin');
    await api()
      .post('/api/v1/users')
      .set(auth(token))
      .send({ email: 'wild@test.local', fullName: 'a_b', role: 'viewer' })
      .expect(201);
    const total = async (q: string) =>
      (await api().get(`/api/v1/users?q=${encodeURIComponent(q)}`).set(auth(token)).expect(200)).body.meta.total;
    expect(await total('a_b')).toBe(1);
    expect(await total('a%b')).toBe(0);
    expect(await total('axb')).toBe(0);
  });

  it('creates a user with a generated temporary password, returned once', async () => {
    const { token } = await loginAs(app, 'admin');
    const res = await api()
      .post('/api/v1/users')
      .set(auth(token))
      .send({ email: 'New.Person@Test.local', fullName: 'New Person', role: 'finance' })
      .expect(201);
    const tp = res.body.data.temporaryPassword as string;
    expect(res.headers['cache-control']).toBe('no-store');
    expect(tp).toHaveLength(16);
    expect(tp).toMatch(/\p{L}/u);
    expect(tp).toMatch(/\p{Nd}/u);
    expect(res.body.data.mustChangePassword).toBe(true);
    expect(keys(res.body).some((k) => /hash/i.test(k))).toBe(false);
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'new.person@test.local', password: tp })
      .expect(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'user.created' } });
    expect(JSON.stringify(audit, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(tp);
    const got = await api()
      .get('/api/v1/users?q=new.person')
      .set(auth(token))
      .expect(200);
    expect(got.body.data[0].role).toBe('finance');
  });

  it('creates with a supplied password (no temporaryPassword) and validates it', async () => {
    const { token } = await loginAs(app, 'admin');
    const bad = await api()
      .post('/api/v1/users')
      .set(auth(token))
      .send({ email: 'p1@test.local', fullName: 'P One', role: 'viewer', password: 'short' })
      .expect(400);
    expect(bad.body.error.fields.password).toBe('Use at least 10 characters, with letters and digits.');
    const res = await api()
      .post('/api/v1/users')
      .set(auth(token))
      .send({ email: 'p1@test.local', fullName: 'P One', role: 'viewer', password: TEST_PASSWORD })
      .expect(201);
    expect(res.body.data.temporaryPassword).toBeUndefined();
  });

  it('rejects a duplicate email case-insensitively with fields.email', async () => {
    const { token } = await loginAs(app, 'admin');
    const res = await api()
      .post('/api/v1/users')
      .set(auth(token))
      .send({ email: 'ADMIN@test.local', fullName: 'Dup', role: 'viewer' })
      .expect(409);
    expect(res.body.error.fields.email).toBe('An account with this email already exists.');
  });

  it('updates name and role; unknown id is 404; audit written', async () => {
    const { token } = await loginAs(app, 'admin');
    const id = await ensureUser(app, 'viewer');
    const res = await api()
      .patch(`/api/v1/users/${id}`)
      .set(auth(token))
      .send({ fullName: 'Renamed Viewer', role: 'finance' })
      .expect(200);
    expect(res.body.data).toEqual(expect.objectContaining({ fullName: 'Renamed Viewer', role: 'finance' }));
    const upd = await prisma.auditLog.findMany({ where: { action: 'user.updated', entityId: id } });
    expect(upd).toHaveLength(1);
    expect(upd[0].changes).toEqual({
      fullName: { from: 'Test viewer', to: 'Renamed Viewer' },
      role: { from: 'viewer', to: 'finance' },
    });
    await api()
      .patch('/api/v1/users/00000000-0000-0000-0000-000000000000')
      .set(auth(token))
      .send({ fullName: 'x' })
      .expect(404);
    await api().patch('/api/v1/users/not-a-uuid').set(auth(token)).send({}).expect(400);
  });

  it('disabling kills the user\'s access token and refresh tokens; re-enable works', async () => {
    const { token } = await loginAs(app, 'admin');
    const target = await loginAs(app, 'viewer');
    await api().get('/api/v1/auth/me').set(auth(target.token)).expect(200);
    await api().patch(`/api/v1/users/${target.user.id}/status`).set(auth(token)).send({ status: 'DISABLED' }).expect(200);
    await api().get('/api/v1/auth/me').set(auth(target.token)).expect(401);
    expect(await prisma.refreshToken.count({ where: { userId: target.user.id, revokedAt: null } })).toBe(0);
    await api().post('/api/v1/auth/login').send({ email: 'viewer@test.local', password: TEST_PASSWORD }).expect(401);
    const res = await api().patch(`/api/v1/users/${target.user.id}/status`).set(auth(token)).send({ status: 'ACTIVE' }).expect(200);
    expect(res.body.data.status).toBe('ACTIVE');
    await api().post('/api/v1/auth/login').send({ email: 'viewer@test.local', password: TEST_PASSWORD }).expect(200);
    expect(await prisma.auditLog.count({ where: { action: 'user.status_changed', entityId: target.user.id } })).toBe(2);
    await api().patch(`/api/v1/users/${target.user.id}/status`).set(auth(token)).send({ status: 'bogus' }).expect(400);
  });

  it('enforces the last-admin rule', async () => {
    const admin = await loginAs(app, 'admin');
    // self-disable / self-demote
    for (const [path, body] of [
      [`/api/v1/users/${admin.user.id}/status`, { status: 'DISABLED' }],
      [`/api/v1/users/${admin.user.id}`, { role: 'viewer' }],
    ] as const) {
      const res = await api().patch(path).set(auth(admin.token)).send(body).expect(409);
      expect(res.body.error.message).toBe(LAST_ADMIN);
    }
    // a second admin may be demoted/disabled by the first while the first remains
    const second = await api()
      .post('/api/v1/users')
      .set(auth(admin.token))
      .send({ email: 'admin2@test.local', fullName: 'Admin Two', role: 'admin' })
      .expect(201);
    const id2 = second.body.data.id as string;
    await api().patch(`/api/v1/users/${id2}`).set(auth(admin.token)).send({ role: 'hr' }).expect(200);
    await api().patch(`/api/v1/users/${id2}`).set(auth(admin.token)).send({ role: 'admin' }).expect(200);
    // admin2 cannot be demoted/disabled once it is the only active admin left
    await api().patch(`/api/v1/users/${id2}/status`).set(auth(admin.token)).send({ status: 'DISABLED' }).expect(200);
    await prisma.user.update({ where: { id: id2 }, data: { status: 'ACTIVE' } });
    // a non-admin cannot act, so emulate "actor is another admin" by making admin1 the target of admin2
    const hash = (await prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } })).passwordHash;
    await prisma.user.update({ where: { id: id2 }, data: { passwordHash: hash, mustChangePassword: false } });
    const t2 = (await api().post('/api/v1/auth/login').send({ email: 'admin2@test.local', password: TEST_PASSWORD }).expect(200)).body.data.accessToken;
    await api().patch(`/api/v1/users/${admin.user.id}/status`).set(auth(t2)).send({ status: 'DISABLED' }).expect(200);
    // admin1 is now disabled; admin2 is the last active admin and is also the actor
    const res = await api().patch(`/api/v1/users/${id2}`).set(auth(t2)).send({ role: 'hr' }).expect(409);
    expect(res.body.error.message).toBe(LAST_ADMIN);
  });

  it('two concurrent demotions cannot both pass', async () => {
    await resetDb(createTestPrisma());
    const a = await loginAs(app, 'admin');
    const bId = await ensureUser(app, 'admin', { email: 'adminb@test.local' });
    const b = (await api().post('/api/v1/auth/login').send({ email: 'adminb@test.local', password: TEST_PASSWORD }).expect(200)).body.data;
    const [r1, r2] = await Promise.all([
      api().patch(`/api/v1/users/${bId}`).set(auth(a.token)).send({ role: 'viewer' }),
      api().patch(`/api/v1/users/${a.user.id}`).set(auth(b.accessToken)).send({ role: 'viewer' }),
    ]);
    const statuses = [r1.status, r2.status].sort((x, y) => x - y);
    expect(statuses[1]).toBe(409);
    expect(await prisma.user.count({ where: { status: 'ACTIVE', role: { key: 'admin' } } })).toBeGreaterThanOrEqual(1);
  });

  it('creates a reset link and audits it without the token', async () => {
    const { token } = await loginAs(app, 'admin');
    const id = await ensureUser(app, 'viewer');
    const res = await api().post(`/api/v1/users/${id}/reset-password-link`).set(auth(token)).expect(201);
    expect(res.body.data.link).toMatch(/^https?:\/\//);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'user.reset_link_created', entityId: id } });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(res.body.data.link);
    expect(res.headers['cache-control']).toBe('no-store');
    await prisma.user.update({ where: { id }, data: { status: 'DISABLED' } });
    const dis = await api().post(`/api/v1/users/${id}/reset-password-link`).set(auth(token)).expect(409);
    expect(dis.body.error.message).toBe('This account is disabled.');
    await prisma.user.update({ where: { id }, data: { status: 'ACTIVE' } });
    await api().post('/api/v1/users/00000000-0000-0000-0000-000000000000/reset-password-link').set(auth(token)).expect(404);
  });

  it('language preference persists and /auth/me reflects it, even with password change pending', async () => {
    await ensureUser(app, 'viewer', { email: 'pref@test.local', mustChangePassword: true });
    const login = await api().post('/api/v1/auth/login').send({ email: 'pref@test.local', password: TEST_PASSWORD }).expect(200);
    const t = login.body.data.accessToken;
    const res = await api().patch('/api/v1/auth/me/preferences').set(auth(t)).send({ language: 'ar' }).expect(200);
    expect(res.body.data.language).toBe('ar');
    const me = await api().get('/api/v1/auth/me').set(auth(t)).expect(200);
    expect(me.body.data.language).toBe('ar');
    await api().patch('/api/v1/auth/me/preferences').set(auth(t)).send({ language: 'fr' }).expect(400);
    expect(await prisma.auditLog.count({ where: { action: 'user.preferences_updated' } })).toBe(1);
  });
});
