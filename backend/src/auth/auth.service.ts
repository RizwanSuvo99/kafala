import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CLOCK, type Clock } from '../common/clock.js';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { RoleKey } from '../roles/permissions.js';
import type { AccessClaims, AuthUser } from './auth-user.js';
import { PasswordService } from './password.service.js';
import {
  SESSION_ENDED,
  TokenService,
  type TokenMeta,
} from './token.service.js';

export const BAD_CREDENTIALS = 'Email or password is incorrect.';
export const LOCKED_MESSAGE = 'Too many attempts. Try again in 15 minutes.';
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MS = 15 * 60 * 1000;

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export interface LoadedUser {
  user: AuthUser;
  status: 'ACTIVE' | 'DISABLED';
  tokenVersion: number;
}

interface AuthRow {
  id: string;
  email: string;
  full_name: string;
  status: 'ACTIVE' | 'DISABLED';
  language: 'en' | 'ar';
  must_change_password: boolean;
  token_version: number;
  role: RoleKey;
  permissions: string[];
}

type Db = Prisma.TransactionClient;

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditService) private readonly auditLog: AuditService,
  ) {}

  /** The user with role key and permission keys, in one query. */
  async loadAuthUser(id: string): Promise<LoadedUser | null> {
    const rows = await this.prisma.$queryRaw<AuthRow[]>`
      SELECT u.id, u.email::text AS email, u.full_name, u.status::text AS status, u.language::text AS language,
             u.must_change_password, u.token_version, r.key AS role,
             COALESCE(array_agg(p.key ORDER BY p.key) FILTER (WHERE p.key IS NOT NULL), '{}') AS permissions
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN role_permissions rp ON rp.role_id = r.id
      LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE u.id = ${id}::uuid
      GROUP BY u.id, r.key`;
    const r = rows[0];
    if (!r) return null;
    return {
      status: r.status,
      tokenVersion: r.token_version,
      user: {
        id: r.id,
        email: r.email,
        fullName: r.full_name,
        role: r.role,
        permissions: r.permissions,
        mustChangePassword: r.must_change_password,
        language: r.language,
      },
    };
  }

  /** Persists the UI language and returns the refreshed signed-in user. */
  async updateLanguage(
    user: AuthUser,
    language: 'en' | 'ar',
    ip: string | null,
  ): Promise<AuthUser> {
    await this.prisma.tx(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { language } });
      await this.auditLog.record(tx, {
        actorId: user.id,
        action: 'user.preferences_updated',
        entityType: 'user',
        entityId: user.id,
        summary: 'Updated preferences.',
        changes: { language: { from: user.language, to: language } },
        ip,
      });
    });
    return (await this.loadAuthUser(user.id))!.user;
  }

  async login(
    email: string,
    password: string,
    meta: TokenMeta,
  ): Promise<Session> {
    const now = this.clock.now();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await this.passwords.verifyDummy(password);
      await this.audit(
        this.prisma,
        null,
        'auth.login_failed',
        null,
        'Sign-in failed for an unknown email.',
        meta,
      );
      throw new UnauthorizedException(BAD_CREDENTIALS);
    }
    if (user.lockedUntil && user.lockedUntil > now) {
      // Same work as a real attempt, so a locked account does not answer measurably faster.
      await this.passwords.verifyDummy(password);
      throw new HttpException(LOCKED_MESSAGE, HttpStatus.LOCKED);
    }

    const ok = await this.passwords.verify(user.passwordHash, password);
    if (!ok) {
      await this.prisma.tx(async (tx) => {
        const { lockedNow } = await this.recordFailure(tx, user.id, now);
        await this.audit(
          tx,
          user.id,
          'auth.login_failed',
          user.id,
          lockedNow
            ? 'Sign-in failed; account locked for 15 minutes.'
            : 'Sign-in failed (wrong password).',
          meta,
        );
      });
      throw new UnauthorizedException(BAD_CREDENTIALS);
    }
    if (user.status !== 'ACTIVE') {
      await this.audit(
        this.prisma,
        user.id,
        'auth.login_failed',
        user.id,
        'Sign-in refused: account disabled.',
        meta,
      );
      throw new UnauthorizedException(BAD_CREDENTIALS);
    }

    const refreshToken = await this.prisma.tx(async (tx) => {
      // Only clear the counter if no lock was set meanwhile by a parallel failed attempt.
      const cleared = await tx.user.updateMany({
        where: {
          id: user.id,
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
        },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
      });
      if (cleared.count === 0) return null;
      await this.audit(tx, user.id, 'auth.login', user.id, 'Signed in.', meta);
      return this.tokens.issue(user.id, meta, tx);
    });
    if (refreshToken === null) {
      throw new HttpException(LOCKED_MESSAGE, HttpStatus.LOCKED);
    }
    return this.session(user.id, refreshToken);
  }

  /**
   * Atomically counts one failed password check (login or change-password). Concurrent failures
   * serialize on the row lock, so none is lost. A lock that has expired starts a fresh count; an
   * active lock is never cleared or extended here. Locks for LOCK_MS once the count reaches
   * MAX_FAILED_LOGINS. `lockedNow` is true only for the failure that set the lock.
   */
  private async recordFailure(
    db: Db,
    userId: string,
    now: Date,
  ): Promise<{ count: number; lockedNow: boolean }> {
    const lockUntil = new Date(now.getTime() + LOCK_MS);
    const rows = await db.$queryRaw<
      { failed_login_count: number; locked_now: boolean }[]
    >`
      WITH prev AS (
        SELECT id, failed_login_count, locked_until,
               (locked_until IS NOT NULL AND locked_until <= ${now}) AS expired
        FROM users WHERE id = ${userId}::uuid FOR UPDATE
      ), next AS (
        SELECT id, locked_until, expired,
               CASE WHEN expired THEN 1 ELSE failed_login_count + 1 END AS cnt
        FROM prev
      )
      UPDATE users u SET
        failed_login_count = next.cnt,
        locked_until = CASE
          WHEN next.cnt >= ${MAX_FAILED_LOGINS} AND (next.locked_until IS NULL OR next.expired)
            THEN ${lockUntil}
          ELSE u.locked_until END
      FROM next WHERE u.id = next.id
      RETURNING u.failed_login_count,
        (next.cnt >= ${MAX_FAILED_LOGINS} AND (next.locked_until IS NULL OR next.expired)) AS locked_now`;
    const r = rows[0];
    return { count: r.failed_login_count, lockedNow: r.locked_now };
  }

  async refresh(raw: string | undefined, meta: TokenMeta): Promise<Session> {
    if (!raw) throw new UnauthorizedException(SESSION_ENDED);
    const { token, userId } = await this.tokens.rotate(raw, meta);
    return this.session(userId, token);
  }

  /** Revokes the presented refresh token's family. Always succeeds. */
  async logout(raw: string | undefined): Promise<void> {
    if (raw) await this.tokens.revokeFamily(raw);
  }

  async logoutAll(user: AuthUser, meta: TokenMeta): Promise<void> {
    await this.prisma.tx(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { tokenVersion: { increment: 1 } },
      });
      await this.tokens.revokeAllForUser(user.id, tx);
      await this.audit(
        tx,
        user.id,
        'auth.logout_all',
        user.id,
        'Signed out everywhere.',
        meta,
      );
    });
  }

  /** Verifies the current password, stores the new one, ends all other sessions and returns a new refresh token. */
  async changePassword(
    user: AuthUser,
    currentPassword: string,
    newPassword: string,
    meta: TokenMeta,
    sessionTokenVersion: number,
  ): Promise<string> {
    const now = this.clock.now();
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    if (row.lockedUntil && row.lockedUntil > now) {
      throw new HttpException(LOCKED_MESSAGE, HttpStatus.LOCKED);
    }
    if (!(await this.passwords.verify(row.passwordHash, currentPassword))) {
      const lockedNow = await this.prisma.tx(async (tx) => {
        const r = await this.recordFailure(tx, user.id, now);
        if (r.lockedNow) {
          // Treat as a stolen session: end every session of this user.
          await tx.user.update({
            where: { id: user.id },
            data: { tokenVersion: { increment: 1 } },
          });
          await this.tokens.revokeAllForUser(user.id, tx);
        }
        await this.audit(
          tx,
          user.id,
          'auth.password_change_failed',
          user.id,
          r.lockedNow
            ? 'Password change failed; account locked for 15 minutes and signed out everywhere.'
            : 'Password change failed (wrong current password).',
          meta,
        );
        return r.lockedNow;
      });
      if (lockedNow) throw new HttpException(LOCKED_MESSAGE, HttpStatus.LOCKED);
      const message = 'Current password is incorrect.';
      throw new BadRequestException({
        message,
        fields: { currentPassword: message },
      });
    }
    if (newPassword === currentPassword) {
      const message = 'Choose a password different from your current one.';
      throw new BadRequestException({
        message,
        fields: { newPassword: message },
      });
    }
    const passwordHash = await this.passwords.hash(newPassword);
    return this.prisma.tx(async (tx) => {
      // Re-check under the row lock: failures may have locked the account or ended this session
      // (token_version bump) while this request was verifying the password outside the transaction.
      const [current] = await tx.$queryRaw<
        { locked_until: Date | null; token_version: number }[]
      >`SELECT locked_until, token_version FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      if (!current || current.token_version !== sessionTokenVersion) {
        throw new UnauthorizedException(SESSION_ENDED);
      }
      if (current.locked_until && current.locked_until > this.clock.now()) {
        throw new HttpException(LOCKED_MESSAGE, HttpStatus.LOCKED);
      }
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          mustChangePassword: false,
          failedLoginCount: 0,
          tokenVersion: { increment: 1 },
        },
      });
      await this.tokens.revokeAllForUser(user.id, tx);
      await this.audit(
        tx,
        user.id,
        'auth.password_changed',
        user.id,
        'Changed own password.',
        meta,
      );
      return this.tokens.issue(user.id, meta, tx);
    });
  }

  private async session(
    userId: string,
    refreshToken: string,
  ): Promise<Session> {
    const loaded = await this.loadAuthUser(userId);
    if (!loaded || loaded.status !== 'ACTIVE') {
      await this.tokens.revokeAllForUser(userId);
      throw new UnauthorizedException(SESSION_ENDED);
    }
    const claims: AccessClaims = {
      sub: userId,
      role: loaded.user.role,
      tv: loaded.tokenVersion,
    };
    return {
      accessToken: await this.jwt.signAsync(claims),
      refreshToken,
      user: loaded.user,
    };
  }

  private async audit(
    db: Db | PrismaService,
    actorId: string | null,
    action: string,
    entityId: string | null,
    summary: string,
    meta: TokenMeta,
  ): Promise<void> {
    await this.auditLog.record(db, {
      actorId,
      action,
      entityType: 'user',
      entityId,
      summary,
      ip: meta.ip ?? null,
    });
  }
}
