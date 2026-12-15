import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';

export type AuditClient = Prisma.TransactionClient | PrismaService;

export interface AuditEntry {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  changes?: Record<string, unknown> | null;
  ip?: string | null;
}

export type RecentScope = 'all' | 'workers' | 'finance' | 'nonAuth';

export interface AuditRow {
  id: string;
  at: Date;
  actor: { id: string; fullName: string } | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary: string | null;
  changes: unknown;
}

/** Keys that must never be written to the audit log, even when a caller lists them. */
const SENSITIVE = /password|token|hash|photo/i;

function normalise(value: unknown): unknown {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Prisma.Decimal) return value.toString();
  return value;
}

/** Deep copy without any key that looks sensitive (defence in depth for hand-built `changes`). */
export function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Prisma.Decimal) return value.toString();
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (!SENSITIVE.test(k)) out[k] = scrub(v);
    }
    return out;
  }
  return value;
}

/** Changed fields only, as `{ field: { from, to } }`; sensitive keys are dropped. */
export function diff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: readonly string[],
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const f of fields) {
    if (SENSITIVE.test(f)) continue;
    const from = normalise(before[f]);
    const to = normalise(after[f]);
    if (JSON.stringify(from) !== JSON.stringify(to)) out[f] = { from, to };
  }
  return out;
}

/** The instant at which calendar day `ymd` starts in time zone `tz`. */
export function startOfDayIn(tz: string, ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asLocal = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return new Date(guess - (asLocal - guess));
}

export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export interface AuditFilter {
  actor?: string;
  entityType?: string;
  entityId?: string;
  from?: string;
  to?: string;
}

const SCOPES: Record<RecentScope, Prisma.AuditLogWhereInput> = {
  all: {},
  workers: { action: { startsWith: 'worker.' } },
  finance: { OR: [{ action: { startsWith: 'payment.' } }, { action: { startsWith: 'expense.' } }] },
  nonAuth: { NOT: { action: { startsWith: 'auth.' } } },
};

const rowSelect = {
  id: true,
  at: true,
  action: true,
  entityType: true,
  entityId: true,
  summary: true,
  changes: true,
  actor: { select: { id: true, fullName: true } },
} satisfies Prisma.AuditLogSelect;

@Injectable()
export class AuditService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  /** Writes one audit row with the given client; pass the open transaction to stay atomic. */
  async record(client: AuditClient, e: AuditEntry): Promise<void> {
    await client.auditLog.create({
      data: {
        actorId: e.actorId,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        summary: e.summary,
        changes: (e.changes == null ? undefined : scrub(e.changes)) as
          | Prisma.InputJsonValue
          | undefined,
        ip: e.ip ?? null,
      },
    });
  }

  private tz(): string {
    return this.config.get('APP_TIMEZONE', { infer: true }) ?? 'Asia/Riyadh';
  }

  private range(from?: string, to?: string): Prisma.AuditLogWhereInput {
    const at: Prisma.DateTimeFilter = {};
    if (from) at.gte = startOfDayIn(this.tz(), from);
    if (to) at.lt = startOfDayIn(this.tz(), addDays(to, 1));
    return from || to ? { at } : {};
  }

  private map(r: {
    id: bigint;
    at: Date;
    action: string;
    entityType: string | null;
    entityId: string | null;
    summary: string | null;
    changes: unknown;
    actor: { id: string; fullName: string } | null;
  }): AuditRow {
    return { ...r, id: r.id.toString() };
  }

  async list(f: AuditFilter, skip: number, take: number) {
    const where: Prisma.AuditLogWhereInput = {
      ...(f.actor ? { actorId: f.actor } : {}),
      ...(f.entityType ? { entityType: f.entityType } : {}),
      ...(f.entityId ? { entityId: f.entityId } : {}),
      ...this.range(f.from, f.to),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        select: rowSelect,
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items: rows.map((r) => this.map(r)), total };
  }

  /** Newest-first activity feed for the dashboard. */
  async recent(opts: {
    scope: RecentScope;
    limit: number;
    from?: string;
    to?: string;
  }): Promise<AuditRow[]> {
    const rows = await this.prisma.auditLog.findMany({
      where: { AND: [SCOPES[opts.scope], this.range(opts.from, opts.to)] },
      select: rowSelect,
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: opts.limit,
    });
    return rows.map((r) => this.map(r));
  }
}
