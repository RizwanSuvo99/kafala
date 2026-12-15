import { Controller, Get, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { FakeClock } from '../src/common/clock.js';
import { CurrentUser } from '../src/common/decorators/current-user.decorator.js';
import type { AuthUser } from '../src/auth/auth-user.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { PasswordService } from '../src/auth/password.service.js';
import { LOCK_MS } from '../src/auth/auth.service.js';
import { createTestApp } from './helpers/app.js';
import {
  ensureUser,
  loginAs,
  refreshCookie,
  TEST_PASSWORD,
} from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { seedReference } from '../prisma/seed.js';

/** A protected, non-allow-listed route (stands in for GET /workers until Task 12 exists). */
@Controller('test-probe')
class ProbeController {
  @Get()
  probe(@CurrentUser() user: AuthUser) {
    return { data: { id: user.id } };
  }
}

const SESSION_ENDED = 'Your session has ended. Please sign in again.';
const BAD_CREDENTIALS = 'Email or password is incorrect.';

describe('auth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clock = new FakeClock();
  const http = () => request(app.getHttpServer());
  const refresh = (cookie: string) =>
    http()
      .post('/api/v1/auth/refresh')
      .set('X-Requested-With', 'kafala')
      .set('Cookie', cookie);

  beforeAll(async () => {
    app = await createTestApp({ clock, controllers: [ProbeController] });
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    clock.set(new Date());
    await resetDb(prisma);
    await seedReference(prisma);
  });

  it('health stays public', async () => {
    await http().get('/api/v1/health').expect(200);
  });

  it('login succeeds, returns accessToken + AuthUser, and sets the refresh cookie with the right flags', async () => {
    await ensureUser(app, 'finance');
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'FINANCE@test.local', password: TEST_PASSWORD })
      .expect(200);
    expect(typeof res.body.data.accessToken).toBe('string');
    const user = res.body.data.user;
    expect(user).toMatchObject({
      email: 'finance@test.local',
      fullName: 'Test finance',
      role: 'finance',
      mustChangePassword: false,
      language: 'en',
    });
    expect(user.permissions).toContain('payments:create');
    expect(user.permissions).not.toContain('users:manage');
    expect(user).not.toHaveProperty('passwordHash');

    const setCookie = (res.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.startsWith('kafala_rt='),
    )!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(setCookie).toMatch(/Max-Age=604800/);
    expect(setCookie).not.toMatch(/Secure/i); // REFRESH_COOKIE_SECURE=false in tests

    const db = await prisma.user.findUniqueOrThrow({
      where: { email: 'finance@test.local' },
    });
    expect(db.lastLoginAt).not.toBeNull();
    const rt = await prisma.refreshToken.findFirstOrThrow({
      where: { userId: db.id },
    });
    expect(rt.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(setCookie).not.toContain(rt.tokenHash);
  });

  it('GET /auth/me returns the current AuthUser; without a token it is 401', async () => {
    const { token, user } = await loginAs(app, 'hr');
    const res = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(res.body.data).toEqual(user);
    const anon = await http().get('/api/v1/auth/me').expect(401);
    expect(anon.body.error.message).toBe(SESSION_ENDED);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer not-a-jwt')
      .expect(401);
  });

  it('wrong password and unknown email give the same 401 message', async () => {
    await ensureUser(app, 'viewer');
    const wrong = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: 'Wrong-passw0rd' })
      .expect(401);
    const unknown = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@test.local', password: 'Wrong-passw0rd' })
      .expect(401);
    expect(wrong.body.error.message).toBe(BAD_CREDENTIALS);
    expect(unknown.body.error).toEqual(wrong.body.error);
  });

  it('locks the account: the 6th attempt within 15 minutes returns 423, even with the right password', async () => {
    await ensureUser(app, 'viewer');
    for (let i = 0; i < 5; i++) {
      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'viewer@test.local', password: 'Wrong-passw0rd' })
        .expect(401);
    }
    const sixth = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(423);
    expect(sixth.body.error.message).toBe(
      'Too many attempts. Try again in 15 minutes.',
    );

    clock.advance(15 * 60_000 + 1000);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(200);
    const u = await prisma.user.findUniqueOrThrow({
      where: { email: 'viewer@test.local' },
    });
    expect(u.failedLoginCount).toBe(0);
    expect(u.lockedUntil).toBeNull();
  });

  it('parallel wrong-password logins cannot bypass the lockout counter', async () => {
    await ensureUser(app, 'viewer');
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        http()
          .post('/api/v1/auth/login')
          .send({ email: 'viewer@test.local', password: 'Wrong-passw0rd' }),
      ),
    );
    for (const r of results) expect([401, 423]).toContain(r.status);
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(423);
    expect(res.body.error.message).toBe(
      'Too many attempts. Try again in 15 minutes.',
    );
    const u = await prisma.user.findUniqueOrThrow({
      where: { email: 'viewer@test.local' },
    });
    expect(u.failedLoginCount).toBeGreaterThanOrEqual(5);
    expect(u.lockedUntil!.getTime()).toBeGreaterThan(clock.now().getTime());
  });

  it('after a lock expires, one more failure starts a fresh count instead of re-locking', async () => {
    await ensureUser(app, 'viewer');
    for (let i = 0; i < 5; i++) {
      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'viewer@test.local', password: 'Wrong-passw0rd' });
    }
    clock.advance(15 * 60_000 + 1000);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: 'Wrong-passw0rd' })
      .expect(401);
    const u = await prisma.user.findUniqueOrThrow({
      where: { email: 'viewer@test.local' },
    });
    expect(u.failedLoginCount).toBe(1);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(200);
  });

  it('change-password: 5 wrong current passwords lock the account, end the session and audit', async () => {
    const { token, cookie, user } = await loginAs(app, 'viewer');
    const auth = { Authorization: `Bearer ${token}` };
    const attempt = () =>
      http().post('/api/v1/auth/change-password').set(auth).send({
        currentPassword: 'Not-the-passw0rd',
        newPassword: 'Brand-new-passw0rd',
      });
    for (let i = 0; i < 4; i++) await attempt().expect(400);
    const fifth = await attempt().expect(423);
    expect(fifth.body.error.message).toBe(
      'Too many attempts. Try again in 15 minutes.',
    );

    await http().get('/api/v1/auth/me').set(auth).expect(401);
    await refresh(cookie).expect(401);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(423);
    const failed = await prisma.auditLog.count({
      where: { action: 'auth.password_change_failed', actorId: user.id },
    });
    expect(failed).toBe(5);
  });

  it('change-password: parallel wrong attempts still lock the account', async () => {
    const { token } = await loginAs(app, 'viewer');
    await Promise.all(
      Array.from({ length: 8 }, () =>
        http()
          .post('/api/v1/auth/change-password')
          .set('Authorization', `Bearer ${token}`)
          .send({
            currentPassword: 'Not-the-passw0rd',
            newPassword: 'Brand-new-passw0rd',
          }),
      ),
    );
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(423);
  });

  it('change-password with a session invalidated by a change-password lockout changes nothing', async () => {
    const { token } = await loginAs(app, 'viewer');
    const auth = { Authorization: `Bearer ${token}` };
    for (let i = 0; i < 5; i++) {
      await http()
        .post('/api/v1/auth/change-password')
        .set(auth)
        .send({
          currentPassword: 'Not-the-passw0rd',
          newPassword: 'Brand-new-passw0rd',
        });
    }
    const res = await http()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'Brand-new-passw0rd',
      });
    expect([401, 423]).toContain(res.status);
    clock.advance(15 * 60_000 + 1000);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: 'Brand-new-passw0rd' })
      .expect(401);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(200);
  });

  // Race: failures lock the account (and end sessions) while a correct request is between its
  // pre-checks and its write. Simulated by locking inside the (slow) password verification.
  it('change-password re-checks the session inside the write transaction (tv bumped meanwhile -> 401)', async () => {
    const { token, user } = await loginAs(app, 'viewer');
    const before = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    const spy = vi
      .spyOn(app.get(PasswordService), 'verify')
      .mockImplementationOnce(async () => {
        await prisma.user.update({
          where: { id: user.id },
          data: {
            lockedUntil: new Date(clock.now().getTime() + LOCK_MS),
            tokenVersion: { increment: 1 },
          },
        });
        return true;
      });
    const res = await http()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'Brand-new-passw0rd',
      })
      .expect(401);
    spy.mockRestore();
    expect(res.body.error.message).toBe(SESSION_ENDED);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(
      await prisma.refreshToken.count({
        where: { userId: user.id, revokedAt: null },
      }),
    ).toBe(1);
  });

  it('change-password re-checks the lock inside the write transaction (locked meanwhile -> 423)', async () => {
    const { token, user } = await loginAs(app, 'viewer');
    const before = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    const spy = vi
      .spyOn(app.get(PasswordService), 'verify')
      .mockImplementationOnce(async () => {
        await prisma.user.update({
          where: { id: user.id },
          data: { lockedUntil: new Date(clock.now().getTime() + LOCK_MS) },
        });
        return true;
      });
    await http()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'Brand-new-passw0rd',
      })
      .expect(423);
    spy.mockRestore();
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.tokenVersion).toBe(before.tokenVersion);
  });

  it('change-password is refused with 423 while the account is locked', async () => {
    const { token } = await loginAs(app, 'viewer');
    await prisma.user.update({
      where: { email: 'viewer@test.local' },
      data: { lockedUntil: new Date(clock.now().getTime() + 60_000) },
    });
    await http()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'Brand-new-passw0rd',
      })
      .expect(423);
  });

  it('change-password rejects a new password equal to the current one', async () => {
    const { token } = await loginAs(app, 'viewer');
    const res = await http()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD })
      .expect(400);
    expect(res.body.error.fields.newPassword).toBe(
      'Choose a password different from your current one.',
    );
  });

  it('successful login resets the failure counter', async () => {
    await ensureUser(app, 'viewer');
    for (let i = 0; i < 4; i++) {
      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'viewer@test.local', password: 'Wrong-passw0rd' });
    }
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(200);
    const u = await prisma.user.findUniqueOrThrow({
      where: { email: 'viewer@test.local' },
    });
    expect(u.failedLoginCount).toBe(0);
  });

  it('a disabled user cannot log in (401)', async () => {
    await ensureUser(app, 'viewer', { status: 'DISABLED' });
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: TEST_PASSWORD })
      .expect(401);
    expect(res.body.error.message).toBe(BAD_CREDENTIALS);
  });

  it('a disabled user loses access on the next request', async () => {
    const { token, user } = await loginAs(app, 'viewer');
    await prisma.user.update({
      where: { id: user.id },
      data: { status: 'DISABLED' },
    });
    const res = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    expect(res.body.error.message).toBe(SESSION_ENDED);
  });

  it('rejects an invalid login body with field errors', async () => {
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'not-an-email' })
      .expect(400);
    expect(Object.keys(res.body.error.fields)).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
  });

  it('refresh without X-Requested-With returns 403', async () => {
    const { cookie } = await loginAs(app, 'viewer');
    await http().post('/api/v1/auth/refresh').set('Cookie', cookie).expect(403);
  });

  it('refresh without a cookie returns 401', async () => {
    await http()
      .post('/api/v1/auth/refresh')
      .set('X-Requested-With', 'kafala')
      .expect(401);
  });

  it('refresh rotates the cookie and returns a usable access token', async () => {
    const { cookie, user } = await loginAs(app, 'viewer');
    const res = await refresh(cookie).expect(200);
    const next = refreshCookie(res);
    expect(next).toMatch(/^kafala_rt=/);
    expect(next).not.toBe(cookie);
    expect(res.body.data.user).toEqual(user);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${res.body.data.accessToken}`)
      .expect(200);
    await refresh(next).expect(200);
  });

  it('the same old cookie within 10s returns 200 with the same successor (concurrent tabs)', async () => {
    const { cookie } = await loginAs(app, 'viewer');
    const first = await refresh(cookie).expect(200);
    clock.advance(5_000);
    const second = await refresh(cookie).expect(200);
    expect(refreshCookie(second)).toBe(refreshCookie(first));
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${second.body.data.accessToken}`)
      .expect(200);
    // The successor is still good.
    await refresh(refreshCookie(first)).expect(200);
  });

  it('two truly concurrent refreshes with the same cookie both succeed with the same successor', async () => {
    const { cookie } = await loginAs(app, 'viewer');
    const [a, b] = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(refreshCookie(a)).toBe(refreshCookie(b));
  });

  it('the old cookie after 10s is reuse: 401, and the whole family (successor too) is revoked', async () => {
    const { cookie, user } = await loginAs(app, 'viewer');
    const first = await refresh(cookie).expect(200);
    const successor = refreshCookie(first);
    clock.advance(11_000);
    const reuse = await refresh(cookie).expect(401);
    expect(reuse.body.error.message).toBe(SESSION_ENDED);
    await refresh(successor).expect(401);
    const live = await prisma.refreshToken.count({
      where: { userId: user.id, revokedAt: null },
    });
    expect(live).toBe(0);
  });

  it('logout returns 204, clears the cookie, and refresh then returns 401', async () => {
    const { cookie, token } = await loginAs(app, 'viewer');
    const res = await http()
      .post('/api/v1/auth/logout')
      .set('X-Requested-With', 'kafala')
      .set('Authorization', `Bearer ${token}`)
      .set('Cookie', cookie)
      .expect(204);
    const cleared = (res.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.startsWith('kafala_rt='),
    )!;
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cleared).toMatch(/Path=\/api\/v1\/auth/);
    await refresh(cookie).expect(401);
  });

  it('logout-all bumps token_version: an existing access token returns 401 and refresh tokens die', async () => {
    const { cookie, token, user } = await loginAs(app, 'viewer');
    await http()
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    const res = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    expect(res.body.error.message).toBe(SESSION_ENDED);
    await refresh(cookie).expect(401);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.tokenVersion).toBe(1);
  });

  it('mustChangePassword: other routes are 403 PASSWORD_CHANGE_REQUIRED until the password is changed', async () => {
    await ensureUser(app, 'hr', { mustChangePassword: true });
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'hr@test.local', password: TEST_PASSWORD })
      .expect(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
    const token = login.body.data.accessToken as string;
    const auth = { Authorization: `Bearer ${token}` };

    const blocked = await http()
      .get('/api/v1/test-probe')
      .set(auth)
      .expect(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await http().post('/api/v1/auth/logout-all').set(auth).expect(403);
    await http().get('/api/v1/auth/me').set(auth).expect(200);

    // Password rule.
    const weak = await http()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'onlyletters' })
      .expect(400);
    expect(weak.body.error.fields.newPassword).toBe(
      'Use at least 10 characters, with letters and digits.',
    );
    await http()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'short1' })
      .expect(400);
    const wrongCurrent = await http()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({
        currentPassword: 'Not-the-passw0rd',
        newPassword: 'Brand-new-passw0rd',
      })
      .expect(400);
    expect(wrongCurrent.body.error.fields.currentPassword).toBeDefined();

    const changed = await http()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'Brand-new-passw0rd',
      })
      .expect(204);
    const newCookie = refreshCookie(changed);
    expect(newCookie).toMatch(/^kafala_rt=/);

    // token_version was bumped: the old access token is dead, the old refresh cookie too.
    await http().get('/api/v1/auth/me').set(auth).expect(401);
    await refresh(refreshCookie(login)).expect(401);

    const fresh = await refresh(newCookie).expect(200);
    expect(fresh.body.data.user.mustChangePassword).toBe(false);
    await http()
      .get('/api/v1/test-probe')
      .set('Authorization', `Bearer ${fresh.body.data.accessToken}`)
      .expect(200);

    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'hr@test.local', password: 'Brand-new-passw0rd' })
      .expect(200);
  });

  it('writes auth.login, auth.login_failed, auth.refresh_reuse, auth.logout_all and auth.password_changed audit rows', async () => {
    const userId = await ensureUser(app, 'viewer');
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: 'Wrong-passw0rd' })
      .expect(401);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'ghost@test.local', password: 'Wrong-passw0rd' })
      .expect(401);
    const { cookie, token } = await loginAs(app, 'viewer');
    await refresh(cookie).expect(200);
    clock.advance(11_000);
    await refresh(cookie).expect(401);
    await http()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'Brand-new-passw0rd',
      })
      .expect(204);
    const { body } = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@test.local', password: 'Brand-new-passw0rd' })
      .expect(200);
    await http()
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${body.data.accessToken}`)
      .expect(204);

    const rows = await prisma.auditLog.findMany({ orderBy: { id: 'asc' } });
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'auth.login',
        'auth.login_failed',
        'auth.refresh_reuse',
        'auth.password_changed',
        'auth.logout_all',
      ]),
    );
    const failed = rows.filter((r) => r.action === 'auth.login_failed');
    expect(failed).toHaveLength(2);
    expect(failed[0].actorId).toBe(userId);
    expect(failed[1].actorId).toBeNull();
    expect(rows.find((r) => r.action === 'auth.refresh_reuse')!.actorId).toBe(
      userId,
    );
    for (const r of rows)
      expect(JSON.stringify(r.changes ?? {})).not.toMatch(/passw0rd/i);
  });
});

describe('auth rate limits (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp({ loginThrottleLimit: 3 });
    prisma = app.get(PrismaService);
    await resetDb(prisma);
    await seedReference(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  it('POST /auth/login returns 429 once the per-minute limit is exceeded', async () => {
    const server = app.getHttpServer();
    for (let i = 0; i < 3; i++) {
      await request(server)
        .post('/api/v1/auth/login')
        .send({ email: 'x@test.local', password: 'Wrong-passw0rd' })
        .expect(401);
    }
    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'x@test.local', password: 'Wrong-passw0rd' })
      .expect(429);
    expect(res.body.error.status).toBe(429);
    // Other routes are not affected by the login limit.
    await request(server).get('/api/v1/health').expect(200);
  });

  it('POST /auth/change-password returns 429 once the per-minute limit is exceeded', async () => {
    await ensureUser(app, 'viewer');
    // loginAs would consume login quota; sign a session directly through the service instead.
    const { AuthService } = await import('../src/auth/auth.service.js');
    const session = await app
      .get(AuthService)
      .login('viewer@test.local', TEST_PASSWORD, {});
    const send = () =>
      request(app.getHttpServer())
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD });
    for (let i = 0; i < 3; i++) await send().expect(400);
    await send().expect(429);
  });
});

describe('refresh rate limit (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // Default limit 2/min: refresh has its own, more generous limit (3 x THROTTLE_LIMIT = 6).
    app = await createTestApp({ throttleLimit: 2 });
    const prisma = app.get(PrismaService);
    await resetDb(prisma);
    await seedReference(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  it('POST /auth/refresh allows 3 x the default limit, then returns 429; other routes keep the default limit', async () => {
    const server = app.getHttpServer();
    const refresh = () =>
      request(server).post('/api/v1/auth/refresh').set('X-Requested-With', 'kafala');
    for (let i = 0; i < 6; i++) await refresh().expect(401); // no cookie: refused, but not rate limited
    const res = await refresh().expect(429);
    expect(res.body.error.status).toBe(429);
    await request(server).get('/api/v1/health').expect(200);
    await request(server).get('/api/v1/health').expect(200);
    await request(server).get('/api/v1/health').expect(429);
  });
});

describe('TRUST_PROXY (e2e)', () => {
  const run = async (trustProxy: string) => {
    process.env.TRUST_PROXY = trustProxy;
    const app = await createTestApp();
    try {
      const prisma = app.get(PrismaService);
      await resetDb(prisma);
      await seedReference(prisma);
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.7')
        .send({ email: 'nobody@test.local', password: 'Wrong-passw0rd' })
        .expect(401);
      return (
        await prisma.auditLog.findFirstOrThrow({
          where: { action: 'auth.login_failed' },
        })
      ).ip;
    } finally {
      delete process.env.TRUST_PROXY;
      await app.close();
    }
  };

  it('ignores X-Forwarded-For by default and honours it with TRUST_PROXY=1', async () => {
    expect(await run('0')).not.toBe('203.0.113.7');
    expect(await run('1')).toBe('203.0.113.7');
  });
});
