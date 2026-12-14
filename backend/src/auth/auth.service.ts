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
      throw new HttpException(LOCKED_MESSAGE, HttpStatus.LOCKED);
    }

    const ok = await this.passwords.verify(user.passwordHash, password);
    if (!ok) {
      const count = user.failedLoginCount + 1;
      const lock = count >= MAX_FAILED_LOGINS;
      await this.prisma.tx(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: lock
            ? {
                failedLoginCount: 0,
                lockedUntil: new Date(now.getTime() + LOCK_MS),
              }
            : { failedLoginCount: count, lockedUntil: null },
        });
        await this.audit(
          tx,
          user.id,
          'auth.login_failed',
          user.id,
          lock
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
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
      });
      await this.audit(tx, user.id, 'auth.login', user.id, 'Signed in.', meta);
      return this.tokens.issue(user.id, meta, tx);
    });
    return this.session(user.id, refreshToken);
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
  ): Promise<string> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    if (!(await this.passwords.verify(row.passwordHash, currentPassword))) {
      const message = 'Current password is incorrect.';
      throw new BadRequestException({
        message,
        fields: { currentPassword: message },
      });
    }
    const passwordHash = await this.passwords.hash(newPassword);
    return this.prisma.tx(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          mustChangePassword: false,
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

  // Replaced by AuditService.record in Task 9.
  private async audit(
    db: Db,
    actorId: string | null,
    action: string,
    entityId: string | null,
    summary: string,
    meta: TokenMeta,
  ): Promise<void> {
    await db.auditLog.create({
      data: {
        actorId,
        action,
        entityType: 'user',
        entityId,
        summary,
        ip: meta.ip ?? null,
      },
    });
  }
}
