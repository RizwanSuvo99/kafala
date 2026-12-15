import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Env } from '../config/env.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { RESET_INVALID } from './dto/reset-password.dto.js';
import { MAILER, type Mailer } from './mailer.js';
import { PasswordService } from './password.service.js';
import { TokenService, type TokenMeta } from './token.service.js';

export const RESET_TTL_MS = 60 * 60 * 1000;

const sha256 = (raw: string) => createHash('sha256').update(raw).digest('hex');

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private newToken() {
    const raw = randomBytes(32).toString('base64url');
    return { raw, hash: sha256(raw) };
  }

  private link(raw: string): string {
    const base = this.config
      .get('APP_URL', { infer: true })
      .replace(/\/+$/, '');
    return `${base}/reset-password?token=${raw}`;
  }

  /** Stores a fresh single-use token (1 h) for the user and returns the link to send. */
  async createResetLink(
    userId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<string> {
    const { raw, hash } = this.newToken();
    await db.passwordResetToken.create({
      data: {
        userId,
        tokenHash: hash,
        expiresAt: new Date(this.clock.now().getTime() + RESET_TTL_MS),
      },
    });
    return this.link(raw);
  }

  /**
   * Does only the user lookup, then returns; the token, audit row and mail for an existing ACTIVE
   * user are handled in the background so the response never depends on whether the account exists.
   */
  async forgot(email: string, meta: TokenMeta): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return;
    void this.dispatch(user.id, user.email, meta).catch((err: unknown) => {
      this.logger.error(
        `Password reset request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  private async dispatch(
    userId: string,
    email: string,
    meta: TokenMeta,
  ): Promise<void> {
    const link = await this.createResetLink(userId);
    await this.audit.record(this.prisma, {
      actorId: null,
      action: 'auth.password_reset_requested',
      entityType: 'user',
      entityId: userId,
      summary: 'Password reset requested.',
      ip: meta.ip ?? null,
    });
    await this.mailer.sendReset(email, link);
  }

  async reset(
    rawToken: string,
    newPassword: string,
    meta: TokenMeta,
  ): Promise<void> {
    const passwordHash = await this.passwords.hash(newPassword);
    const tokenHash = sha256(rawToken);
    await this.prisma.tx(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; user_id: string; expires_at: Date; used_at: Date | null }[]
      >`SELECT id, user_id, expires_at, used_at FROM password_reset_tokens
        WHERE token_hash = ${tokenHash} FOR UPDATE`;
      const row = rows[0];
      const now = this.clock.now();
      const owner = row
        ? await tx.user.findUnique({
            where: { id: row.user_id },
            select: { status: true },
          })
        : null;
      if (
        !row ||
        row.used_at ||
        row.expires_at <= now ||
        owner?.status !== 'ACTIVE'
      ) {
        const message = RESET_INVALID;
        throw new BadRequestException({ message, fields: { token: message } });
      }
      await tx.user.update({
        where: { id: row.user_id },
        data: {
          passwordHash,
          mustChangePassword: false,
          failedLoginCount: 0,
          lockedUntil: null,
          tokenVersion: { increment: 1 },
        },
      });
      await tx.passwordResetToken.updateMany({
        where: { userId: row.user_id, usedAt: null },
        data: { usedAt: now },
      });
      await this.tokens.revokeAllForUser(row.user_id, tx);
      await this.audit.record(tx, {
        actorId: null,
        action: 'auth.password_reset',
        entityType: 'user',
        entityId: row.user_id,
        summary: 'Password reset with an emailed link.',
        ip: meta.ip ?? null,
      });
    });
  }
}
