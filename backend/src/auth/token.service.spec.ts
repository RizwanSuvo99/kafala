import { UnauthorizedException } from '@nestjs/common';
import { FakeClock } from '../common/clock.js';
import { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../database/prisma.service.js';
import { GraceCache, hashToken, TokenService } from './token.service.js';

interface Row {
  id: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  userAgent: string | null;
  ip: string | null;
}

/** Just enough of PrismaService for TokenService, backed by arrays. */
function fakePrisma() {
  const rows: Row[] = [];
  const audits: { action: string; actorId: string | null }[] = [];
  let seq = 0;
  const matches = (r: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(
      ([k, v]) => (r as unknown as Record<string, unknown>)[k] === v,
    );
  const refreshToken = {
    findUnique: async ({ where }: { where: Partial<Row> }) =>
      rows.find((r) => matches(r, where)) ?? null,
    create: async ({ data }: { data: Partial<Row> }) => {
      const defaults = {
        id: `rt-${++seq}`,
        revokedAt: null,
        replacedById: null,
        userAgent: null,
        ip: null,
      };
      const row = { ...defaults, ...data } as Row;
      rows.push(row);
      return row;
    },
    update: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Partial<Row>;
    }) => {
      const row = rows.find((r) => r.id === where.id)!;
      Object.assign(row, data);
      return row;
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: Record<string, unknown>;
      data: Partial<Row>;
    }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
  };
  const auditLog = {
    create: async ({
      data,
    }: {
      data: { action: string; actorId?: string | null };
    }) => {
      audits.push({ action: data.action, actorId: data.actorId ?? null });
      return data;
    },
  };
  const client = { refreshToken, auditLog } as Record<string, unknown>;
  client.$transaction = async (fn: (tx: unknown) => Promise<unknown>) =>
    fn(client);
  client.tx = client.$transaction;
  return { prisma: client as unknown as PrismaService, rows, audits };
}

const meta = { userAgent: 'vitest', ip: '127.0.0.1' };

describe('GraceCache', () => {
  it('returns a value only until its ttl expires (by the injected clock)', () => {
    const clock = new FakeClock(new Date('2026-12-15T10:00:00Z'));
    const cache = new GraceCache(clock, 10_000, 3);
    cache.set('a', 'A');
    clock.advance(10_000);
    expect(cache.get('a')).toBe('A');
    clock.advance(1);
    expect(cache.get('a')).toBeUndefined();
  });

  it('evicts the oldest entry beyond its capacity', () => {
    const cache = new GraceCache(new FakeClock(), 10_000, 2);
    cache.set('a', 'A');
    cache.set('b', 'B');
    cache.set('c', 'C');
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('B');
    expect(cache.get('c')).toBe('C');
  });
});

describe('TokenService', () => {
  let clock: FakeClock;
  let db: ReturnType<typeof fakePrisma>;
  let svc: TokenService;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-12-15T10:00:00Z'));
    db = fakePrisma();
    svc = new TokenService(db.prisma, clock, new AuditService(db.prisma, {} as never));
  });

  it('issue stores only the sha256 hash, valid 7 days, in a new family', async () => {
    const raw = await svc.issue('u1', meta);
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes, base64url
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].tokenHash).toBe(hashToken(raw));
    expect(db.rows[0].tokenHash).not.toContain(raw);
    expect(db.rows[0].expiresAt.getTime() - clock.now().getTime()).toBe(
      7 * 24 * 3600 * 1000,
    );
  });

  it('rotate revokes the row, creates a successor in the same family and links it', async () => {
    const raw = await svc.issue('u1', meta);
    const { token, userId } = await svc.rotate(raw, meta);
    expect(userId).toBe('u1');
    expect(token).not.toBe(raw);
    const [old, next] = db.rows;
    expect(old.revokedAt).toEqual(clock.now());
    expect(old.replacedById).toBe(next.id);
    expect(next.familyId).toBe(old.familyId);
    expect(next.tokenHash).toBe(hashToken(token));
    expect(next.revokedAt).toBeNull();
  });

  it('unknown or expired tokens are rejected', async () => {
    await expect(svc.rotate('nope', meta)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const raw = await svc.issue('u1', meta);
    clock.advance(7 * 24 * 3600 * 1000 + 1);
    await expect(svc.rotate(raw, meta)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('within 10s the old token returns the same successor without revoking the family', async () => {
    const raw = await svc.issue('u1', meta);
    const first = await svc.rotate(raw, meta);
    clock.advance(10_000);
    const again = await svc.rotate(raw, meta);
    expect(again.token).toBe(first.token);
    expect(db.rows.filter((r) => r.revokedAt === null)).toHaveLength(1);
    expect(db.audits).toHaveLength(0);
  });

  it('concurrent rotations of one token share one successor', async () => {
    const raw = await svc.issue('u1', meta);
    const [a, b] = await Promise.all([
      svc.rotate(raw, meta),
      svc.rotate(raw, meta),
    ]);
    expect(a.token).toBe(b.token);
    expect(db.rows).toHaveLength(2);
  });

  it('after 10s reuse revokes the whole family and audits auth.refresh_reuse', async () => {
    const raw = await svc.issue('u1', meta);
    const first = await svc.rotate(raw, meta);
    clock.advance(10_001);
    await expect(svc.rotate(raw, meta)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(db.rows.every((r) => r.revokedAt !== null)).toBe(true);
    expect(db.audits).toEqual([
      { action: 'auth.refresh_reuse', actorId: 'u1' },
    ]);
    await expect(svc.rotate(first.token, meta)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('a grace hit whose successor was revoked meanwhile is rejected', async () => {
    const raw = await svc.issue('u1', meta);
    const first = await svc.rotate(raw, meta);
    await svc.revokeFamily(first.token);
    await expect(svc.rotate(raw, meta)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('a token revoked by logout (no successor) is rejected without a reuse audit', async () => {
    const raw = await svc.issue('u1', meta);
    await svc.revokeFamily(raw);
    await expect(svc.rotate(raw, meta)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(db.audits).toHaveLength(0);
  });

  it('revokeAllForUser revokes every live token of the user', async () => {
    await svc.issue('u1', meta);
    await svc.issue('u1', meta);
    await svc.issue('u2', meta);
    await svc.revokeAllForUser('u1');
    expect(
      db.rows.filter((r) => r.revokedAt === null).map((r) => r.userId),
    ).toEqual(['u2']);
  });
});
