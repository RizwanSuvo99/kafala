import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedReference } from '../prisma/seed.js';
import { MAILER } from '../src/auth/mailer.js';
import { PasswordResetService } from '../src/auth/password-reset.service.js';
import { FakeClock } from '../src/common/clock.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { ensureUser, loginAs, TEST_PASSWORD } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';

const INVALID = 'This reset link is invalid or has expired.';
const NEW_PASSWORD = 'Brand-new-pass-77';

describe('password reset (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clock = new FakeClock();
  const sent: { to: string; link: string }[] = [];
  const mailer = {
    sendReset: async (to: string, link: string) => {
      sent.push({ to, link });
    },
  };
  const http = () => request(app.getHttpServer());
  const forgot = (email: string) =>
    http().post('/api/v1/auth/forgot-password').send({ email });
  const reset = (token: string, newPassword = NEW_PASSWORD) =>
    http().post('/api/v1/auth/reset-password').send({ token, newPassword });
  /** forgot-password finishes its work in the background: wait for the mail to be captured. */
  const forgotAndWait = async (email: string) => {
    const before = sent.length;
    const res = await forgot(email);
    for (let i = 0; i < 200 && sent.length === before; i++)
      await new Promise((r) => setTimeout(r, 10));
    return res;
  };
  const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;

  beforeAll(async () => {
    app = await createTestApp({
      clock,
      overrides: [{ provide: MAILER, useValue: mailer }],
    });
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    clock.set(new Date());
    sent.length = 0;
    await resetDb(prisma);
    await seedReference(prisma);
  });

  it('unknown email: 202, no mail, no audit', async () => {
    const res = await forgot('nobody@test.local').expect(202);
    expect(res.body).toEqual({ data: { ok: true } });
    expect(sent).toHaveLength(0);
    expect(
      await prisma.auditLog.count({
        where: { action: 'auth.password_reset_requested' },
      }),
    ).toBe(0);
  });

  it('disabled user: 202, no mail', async () => {
    await ensureUser(app, 'finance', { status: 'DISABLED' });
    await forgot('finance@test.local').expect(202);
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).toHaveLength(0);
  });

  it('known email: 202, mail sent once with a link, audit row', async () => {
    const id = await ensureUser(app, 'finance');
    const res = await forgotAndWait('finance@test.local');
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ data: { ok: true } });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('finance@test.local');
    expect(sent[0].link).toContain('/reset-password?token=');
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'auth.password_reset_requested' },
    });
    expect(audit.actorId).toBeNull();
    expect(audit.entityId).toBe(id);
    // Only the hash is stored.
    const row = await prisma.passwordResetToken.findFirstOrThrow();
    expect(row.tokenHash).not.toContain(tokenOf(sent[0].link));
  });

  it('reset works: new password logs in, old does not, lockout cleared, audit row', async () => {
    const id = await ensureUser(app, 'finance', { mustChangePassword: true });
    await prisma.user.update({
      where: { id },
      data: { failedLoginCount: 4, lockedUntil: new Date(Date.now() + 1e6) },
    });
    await forgotAndWait('finance@test.local');
    await reset(tokenOf(sent[0].link)).expect(204);
    const u = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(u.failedLoginCount).toBe(0);
    expect(u.lockedUntil).toBeNull();
    expect(u.mustChangePassword).toBe(false);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'finance@test.local', password: TEST_PASSWORD })
      .expect(401);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'finance@test.local', password: NEW_PASSWORD })
      .expect(200);
    expect(
      await prisma.auditLog.count({ where: { action: 'auth.password_reset' } }),
    ).toBe(1);
  });

  it('reusing the token returns 400 with the message and fields.token', async () => {
    await ensureUser(app, 'finance');
    await forgotAndWait('finance@test.local');
    const t = tokenOf(sent[0].link);
    await reset(t).expect(204);
    const res = await reset(t, 'Another-pass-99').expect(400);
    expect(res.body.error.message).toBe(INVALID);
    expect(res.body.error.fields).toEqual({ token: INVALID });
  });

  it('unknown token returns 400', async () => {
    const res = await reset('x'.repeat(43)).expect(400);
    expect(res.body.error.message).toBe(INVALID);
  });

  it('expired token (fake clock) returns 400', async () => {
    await ensureUser(app, 'finance');
    await forgotAndWait('finance@test.local');
    clock.advance(60 * 60 * 1000 + 1000);
    const res = await reset(tokenOf(sent[0].link)).expect(400);
    expect(res.body.error.message).toBe(INVALID);
  });

  it('weak new password returns 400 on newPassword and does not consume the token', async () => {
    await ensureUser(app, 'finance');
    await forgotAndWait('finance@test.local');
    const t = tokenOf(sent[0].link);
    const res = await reset(t, 'short').expect(400);
    expect(res.body.error.fields.newPassword).toBeDefined();
    await reset(t).expect(204);
  });

  it('old access tokens and refresh cookies stop working after reset', async () => {
    const { token, cookie } = await loginAs(app, 'finance');
    await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    await forgotAndWait('finance@test.local');
    await reset(tokenOf(sent[0].link)).expect(204);
    await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    await http()
      .post('/api/v1/auth/refresh')
      .set('X-Requested-With', 'kafala')
      .set('Cookie', cookie)
      .expect(401);
  });

  it('a successful reset invalidates the user\'s other outstanding tokens', async () => {
    await ensureUser(app, 'finance');
    await forgotAndWait('finance@test.local');
    await forgotAndWait('finance@test.local');
    await reset(tokenOf(sent[0].link)).expect(204);
    await reset(tokenOf(sent[1].link), 'Third-pass-1234').expect(400);
  });

  it('reset is refused (400) once the user is disabled', async () => {
    const id = await ensureUser(app, 'finance');
    await forgotAndWait('finance@test.local');
    await prisma.user.update({ where: { id }, data: { status: 'DISABLED' } });
    const res = await reset(tokenOf(sent[0].link)).expect(400);
    expect(res.body.error.message).toBe(INVALID);
  });

  it('createResetLink issues a working link', async () => {
    const id = await ensureUser(app, 'finance');
    const link = await app.get(PasswordResetService).createResetLink(id);
    expect(link).toContain('/reset-password?token=');
    await reset(tokenOf(link)).expect(204);
  });
});

describe('forgot-password mail delivery', () => {
  it('does not wait for, or surface failures of, the mailer', async () => {
    let calls = 0;
    const app = await createTestApp({
      overrides: [
        {
          provide: MAILER,
          useValue: {
            sendReset: () => {
              calls++;
              return new Promise((_, reject) =>
                setTimeout(() => reject(new Error('smtp down')), 1500),
              );
            },
          },
        },
      ],
    });
    try {
      const prisma = app.get(PrismaService);
      await resetDb(prisma);
      await seedReference(prisma);
      await ensureUser(app, 'finance');
      const t0 = Date.now();
      await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'finance@test.local' })
        .expect(202);
      expect(Date.now() - t0).toBeLessThan(1000);
      for (let i = 0; i < 200 && calls === 0; i++)
        await new Promise((r) => setTimeout(r, 10));
      expect(calls).toBe(1);
    } finally {
      await app.close();
    }
  });
});

describe('forgot-password throttling', () => {
  it('is throttled to 5/min', async () => {
    const app = await createTestApp({
      loginThrottleLimit: 5,
      overrides: [{ provide: MAILER, useValue: { sendReset: async () => {} } }],
    });
    try {
      const post = () =>
        request(app.getHttpServer())
          .post('/api/v1/auth/forgot-password')
          .send({ email: 'nobody@test.local' });
      for (let i = 0; i < 5; i++) await post().expect(202);
      await post().expect(429);
    } finally {
      await app.close();
    }
  });
});
