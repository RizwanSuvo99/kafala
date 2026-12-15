import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService, type RecentScope } from '../audit/audit.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { assertDateRange } from '../common/date-range.js';
import { todayIn } from '../common/dates.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { SettingsService } from '../settings/settings.service.js';
import { iqamaStatusOf } from '../workers/worker.mapper.js';
import type { DashboardQueryDto } from './dashboard.query.dto.js';

const MAX_MONTHS = 36;
const NATIONS = ['BD', 'PK', 'IN'] as const;
const KAFALA = ['Active', 'Pending', 'Expired', 'Completed'] as const;
const SCOPE_BY_ROLE: Record<string, RecentScope> = { admin: 'all', hr: 'workers', finance: 'finance', viewer: 'nonAuth' };

const num = (v: unknown): number => Number(v ?? 0);
const money = (v: unknown): number => Math.round(num(v) * 100) / 100;

/** First day of the month `offset` months from the month of `ymd`. */
function monthStart(ymd: string, offset: number): string {
  const [y, m] = ymd.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return d.toISOString().slice(0, 10);
}
const monthKey = (ymd: string): string => ymd.slice(0, 7);

type Totals = { amount: number; paid: number; remaining: number; monthly: number; withBalance: number };

@Injectable()
export class DashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async get(me: AuthUser, q: DashboardQueryDto) {
    const today = todayIn(this.config.get('APP_TIMEZONE', { infer: true }) ?? 'Asia/Riyadh', this.clock.now());
    const from = q.from ?? monthStart(today, -5);
    const to = q.to ?? today;
    assertDateRange(from, to);
    const span = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    if (span > MAX_MONTHS) {
      throw new BadRequestException({
        message: 'Please correct the highlighted fields.',
        fields: { from: 'Choose a range of 36 months or less.' },
      });
    }
    const { installmentAmount: inst, iqamaAlertDays } = await this.settings.get();
    const limit = Prisma.sql`(${today}::date + ${iqamaAlertDays}::int)`;

    // One row per worker: money in numeric; paid is uncapped, remaining is clamped at 0 (as plan()).
    const perWorker = Prisma.sql`
      SELECT w.id, w.nationality_code AS nat, w.amount,
             COALESCE(SUM(p.amount) FILTER (WHERE p.voided_at IS NULL), 0) AS paid
      FROM workers w LEFT JOIN payments p ON p.worker_id = w.id
      WHERE w.archived_at IS NULL
      GROUP BY w.id`;

    const [moneyRows, projRows, headRows, paidRows, alertRows, sampleRows, activity] = await Promise.all([
      this.prisma.$queryRaw<
        { nat: string | null; amount: Prisma.Decimal; paid: Prisma.Decimal; remaining: Prisma.Decimal; monthly: Prisma.Decimal; with_balance: bigint }[]
      >`
        WITH pw AS (${perWorker}), r AS (SELECT nat, amount, paid, GREATEST(0, amount - paid) AS rem FROM pw)
        SELECT nat, COALESCE(SUM(amount), 0) AS amount, COALESCE(SUM(paid), 0) AS paid,
               COALESCE(SUM(rem), 0) AS remaining, COALESCE(SUM(LEAST(${inst}::numeric, rem)), 0) AS monthly,
               COUNT(*) FILTER (WHERE rem > 0) AS with_balance
        FROM r GROUP BY GROUPING SETS ((nat), ())`,
      this.prisma.$queryRaw<{ i: number; value: Prisma.Decimal }[]>`
        WITH pw AS (${perWorker}), r AS (SELECT GREATEST(0, amount - paid) AS rem FROM pw)
        SELECT g.i, COALESCE(SUM(LEAST(${inst}::numeric, GREATEST(0, r.rem - g.i * ${inst}::numeric))), 0) AS value
        FROM generate_series(0, 5) AS g(i) LEFT JOIN r ON true
        GROUP BY g.i ORDER BY g.i`,
      this.prisma.$queryRaw<{ nat: string; kafala: string; employment: string; n: bigint }[]>`
        SELECT nationality_code AS nat, kafala_status::text AS kafala, employment_status::text AS employment, COUNT(*) AS n
        FROM workers WHERE archived_at IS NULL GROUP BY 1, 2, 3`,
      this.prisma.$queryRaw<{ month: string; value: Prisma.Decimal }[]>`
        SELECT to_char(p.paid_on, 'YYYY-MM') AS month, SUM(p.amount) AS value
        FROM payments p JOIN workers w ON w.id = p.worker_id
        WHERE w.archived_at IS NULL AND p.voided_at IS NULL AND p.paid_on BETWEEN ${from}::date AND ${to}::date
        GROUP BY 1`,
      this.prisma.$queryRaw<{ id: string; code: string; name: string; nat: string; expiry: string }[]>`
        SELECT w.id, w.code, w.name, w.nationality_code AS nat, to_char(w.iqama_expiry, 'YYYY-MM-DD') AS expiry
        FROM workers w
        WHERE w.archived_at IS NULL AND w.iqama_expiry <= ${limit}
        ORDER BY w.iqama_expiry, length(w.code), w.code`,
      this.prisma.$queryRaw<{ any: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM workers WHERE archived_at IS NULL AND record_status = 'sample') AS any`,
      this.audit.recent({ scope: SCOPE_BY_ROLE[me.role] ?? 'nonAuth', limit: 10 }),
    ]);

    const toTotals = (r?: (typeof moneyRows)[number]): Totals => ({
      amount: money(r?.amount),
      paid: money(r?.paid),
      remaining: money(r?.remaining),
      monthly: money(r?.monthly),
      withBalance: num(r?.with_balance),
    });
    const all = toTotals(moneyRows.find((r) => r.nat === null));
    const byNat = (k: string) => toTotals(moneyRows.find((r) => r.nat === k));
    const paidInPeriod = money(paidRows.reduce((s, r) => s + num(r.value), 0));
    // Same rounding as the dashboard's pct.toFixed(0).
    const pct = (t: Totals) => (t.amount ? Number(((t.paid / t.amount) * 100).toFixed(0)) : 0);
    const row = (key: string, t: Totals) => ({ key, amount: t.amount, paid: t.paid, remaining: t.remaining, pct: pct(t) });

    const byNationality = { BD: 0, PK: 0, IN: 0 };
    const byKafalaStatus = { Active: 0, Pending: 0, Expired: 0, Completed: 0 };
    let activeEmployment = 0;
    let total = 0;
    for (const h of headRows) {
      const n = num(h.n);
      total += n;
      if ((NATIONS as readonly string[]).includes(h.nat)) byNationality[h.nat as (typeof NATIONS)[number]] += n;
      if ((KAFALA as readonly string[]).includes(h.kafala)) byKafalaStatus[h.kafala as (typeof KAFALA)[number]] += n;
      if (h.employment === 'Active') activeEmployment += n;
    }

    const recorded = new Map(paidRows.map((r) => [r.month, money(r.value)]));
    const monthly: { month: string; value: number; projected: boolean }[] = [];
    for (let i = 0; i < span; i++) {
      const month = monthKey(monthStart(from, i));
      monthly.push({ month, value: recorded.get(month) ?? 0, projected: false });
    }
    for (const r of projRows) monthly.push({ month: monthKey(monthStart(today, 1 + r.i)), value: money(r.value), projected: true });

    return {
      totals: { ...all, paidInPeriod },
      headcount: {
        total,
        byNationality,
        activeEmployment,
        pendingTransfers: byKafalaStatus.Pending,
        completedTransfers: byKafalaStatus.Completed,
      },
      byKafalaStatus,
      progress: [row('all', all), ...NATIONS.map((n) => row(n, byNat(n)))],
      monthly,
      iqamaAlerts: alertRows.map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        nationality: a.nat,
        iqamaExpiry: a.expiry,
        iqamaStatus: iqamaStatusOf(a.expiry, today, iqamaAlertDays),
      })),
      recentActivity: activity.map((a) => ({
        at: a.at.toISOString(),
        actor: a.actor?.fullName ?? null,
        action: a.action,
        summary: a.summary,
        entityType: a.entityType,
        entityId: a.entityId,
      })),
      // Same rule as the app shell banner: any non-archived worker marked as sample data.
      hasSampleData: sampleRows[0]?.any === true,
    };
  }
}
