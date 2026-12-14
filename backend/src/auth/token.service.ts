import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** A rotated token presented again within this window returns the same successor (concurrent tabs). */
export const GRACE_WINDOW_MS = 10_000;
export const SESSION_ENDED = 'Your session has ended. Please sign in again.';

export interface TokenMeta {
  userAgent?: string | null;
  ip?: string | null;
}

/** SHA-256 hex of a raw refresh token. Only this is stored. */
export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

function newRawToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Tiny in-memory LRU with per-entry expiry, driven by the injected clock. Holds the successor's raw
 * token for the grace window only; raw tokens are never persisted. Per process (single-instance target).
 */
export class GraceCache {
  private readonly map = new Map<
    string,
    { value: string; expiresAt: number }
  >();

  constructor(
    private readonly clock: Clock,
    private readonly ttlMs = GRACE_WINDOW_MS,
    private readonly capacity = 10_000,
  ) {}

  set(key: string, value: string): void {
    const now = this.clock.now().getTime();
    this.map.delete(key);
    this.map.set(key, { value, expiresAt: now + this.ttlMs });
    for (const [k, v] of this.map) {
      if (this.map.size <= this.capacity && v.expiresAt >= now) break;
      this.map.delete(k);
    }
  }

  get(key: string): string | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt < this.clock.now().getTime()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }
}

type Db = Prisma.TransactionClient;

@Injectable()
export class TokenService {
  private readonly grace: GraceCache;
  /** Rotations in flight in this process, keyed by token hash, so parallel requests share one successor. */
  private readonly inflight = new Map<
    string,
    Promise<{ token: string; userId: string }>
  >();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.grace = new GraceCache(clock);
  }

  /** Creates a refresh token (new family unless `familyId` is given) and returns the raw value. */
  async issue(
    userId: string,
    meta: TokenMeta,
    db: Db = this.prisma,
    familyId?: string,
  ): Promise<string> {
    return (await this.create(userId, meta, db, familyId)).raw;
  }

  private async create(
    userId: string,
    meta: TokenMeta,
    db: Db,
    familyId?: string,
  ) {
    const raw = newRawToken();
    const row = await db.refreshToken.create({
      data: {
        userId,
        familyId: familyId ?? randomUUID(),
        tokenHash: hashToken(raw),
        expiresAt: new Date(this.clock.now().getTime() + REFRESH_TTL_MS),
        userAgent: meta.userAgent ?? null,
        ip: meta.ip ?? null,
      },
    });
    return { raw, id: row.id };
  }

  /** Rotation with reuse detection and the 10 s grace window (spec section 9). */
  rotate(
    raw: string,
    meta: TokenMeta,
  ): Promise<{ token: string; userId: string }> {
    const hash = hashToken(raw);
    const pending = this.inflight.get(hash);
    if (pending) return pending;
    const p = this.doRotate(hash, meta).finally(() =>
      this.inflight.delete(hash),
    );
    this.inflight.set(hash, p);
    return p;
  }

  private async doRotate(
    hash: string,
    meta: TokenMeta,
  ): Promise<{ token: string; userId: string }> {
    const now = this.clock.now();
    let row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hash },
    });
    if (!row || row.expiresAt <= now)
      throw new UnauthorizedException(SESSION_ENDED);

    if (row.revokedAt === null) {
      const current = row;
      const successor = await this.prisma.tx(async (tx) => {
        // Conditional claim: only one rotation of a given row can win, even across processes.
        const claimed = await tx.refreshToken.updateMany({
          where: { id: current.id, revokedAt: null },
          data: { revokedAt: now },
        });
        if (claimed.count === 0) return null;
        const next = await this.create(
          current.userId,
          meta,
          tx,
          current.familyId,
        );
        await tx.refreshToken.update({
          where: { id: current.id },
          data: { replacedById: next.id },
        });
        return next.raw;
      });
      if (successor) {
        this.grace.set(current.id, successor);
        return { token: successor, userId: current.userId };
      }
      row = await this.prisma.refreshToken.findUnique({
        where: { tokenHash: hash },
      });
      if (!row) throw new UnauthorizedException(SESSION_ENDED);
    }

    // Revoked without a successor: logged out or revoked with its family. Not a reuse signal.
    if (row.replacedById === null)
      throw new UnauthorizedException(SESSION_ENDED);

    if (
      row.revokedAt &&
      now.getTime() - row.revokedAt.getTime() <= GRACE_WINDOW_MS
    ) {
      const cached = this.grace.get(row.id);
      if (cached) {
        const succ = await this.prisma.refreshToken.findUnique({
          where: { tokenHash: hashToken(cached) },
        });
        if (succ && succ.revokedAt === null && succ.expiresAt > now)
          return { token: cached, userId: row.userId };
        throw new UnauthorizedException(SESSION_ENDED);
      }
    }

    await this.prisma.tx(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { familyId: row.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      await this.audit.record(tx, {
        actorId: row.userId,
        action: 'auth.refresh_reuse',
        entityType: 'user',
        entityId: row.userId,
        summary:
          'A rotated refresh token was reused; all sessions of that sign-in were revoked.',
        ip: meta.ip ?? null,
      });
    });
    throw new UnauthorizedException(SESSION_ENDED);
  }

  /** Logout: revokes the presented token's whole family. Unknown tokens are ignored. */
  async revokeFamily(raw: string): Promise<string | null> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(raw) },
    });
    if (!row) return null;
    await this.prisma.refreshToken.updateMany({
      where: { familyId: row.familyId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    return row.userId;
  }

  async revokeAllForUser(userId: string, db: Db = this.prisma): Promise<void> {
    await db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
  }
}
