import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { todayIn } from '../common/dates.js';
import { CompanyService } from '../company/company.service.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { PlanService } from '../finance/plan.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { SettingsService } from '../settings/settings.service.js';
import { toExpenseDto } from '../expenses/expenses.service.js';
import { toPaymentDto } from '../payments/payments.service.js';
import { toWorkerDto } from '../workers/worker.mapper.js';

const money = (v: unknown): number => Math.round(Number(v ?? 0) * 100) / 100;
const workerInclude = { verifiedBy: { select: { id: true, fullName: true } }, photo: { select: { workerId: true } } } as const;

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(PlanService) private readonly plans: PlanService,
    @Inject(CompanyService) private readonly company: CompanyService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Per nationality, same semantics as the dashboard: non-archived workers, non-voided payments, remaining clamped at 0. */
  async summary() {
    const rows = await this.prisma.$queryRaw<
      { nationality: string; workers: bigint; amount: Prisma.Decimal; paid: Prisma.Decimal; remaining: Prisma.Decimal }[]
    >`
      WITH pw AS (
        SELECT w.id, w.nationality_code AS nat, w.amount,
               COALESCE(SUM(p.amount) FILTER (WHERE p.voided_at IS NULL), 0) AS paid
        FROM workers w LEFT JOIN payments p ON p.worker_id = w.id
        WHERE w.archived_at IS NULL
        GROUP BY w.id)
      SELECT n.code AS nationality, COUNT(pw.id) AS workers, COALESCE(SUM(pw.amount), 0) AS amount,
             COALESCE(SUM(pw.paid), 0) AS paid, COALESCE(SUM(GREATEST(0, pw.amount - pw.paid)), 0) AS remaining
      FROM nationalities n LEFT JOIN pw ON pw.nat = n.code
      GROUP BY n.code, n.sort_order ORDER BY n.sort_order`;
    return rows.map((r) => ({
      nationality: r.nationality,
      workers: Number(r.workers),
      amount: money(r.amount),
      paid: money(r.paid),
      remaining: money(r.remaining),
    }));
  }

  async exportData(me: AuthUser, nationality: string | undefined, ip: string | null) {
    let code: string | undefined;
    const wanted = nationality?.trim();
    if (wanted) {
      const n = await this.prisma.nationality.findFirst({ where: { code: { equals: wanted, mode: 'insensitive' } } });
      if (!n) {
        throw new BadRequestException({
          message: 'Please correct the highlighted fields.',
          fields: { nationality: 'Choose a nationality.' },
        });
      }
      code = n.code;
    }
    const today = todayIn(this.config.get('APP_TIMEZONE', { infer: true }) ?? 'Asia/Riyadh', this.clock.now());
    const where = { archivedAt: null, ...(code ? { nationalityCode: code } : {}) };

    const [company, { iqamaAlertDays }, rows] = await Promise.all([
      this.company.get(),
      this.settings.get(),
      this.prisma.worker.findMany({ where, include: workerInclude }),
    ]);
    rows.sort((a, b) => a.code.length - b.code.length || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    const ids = rows.map((r) => r.id);
    const [plans, payments, expenses] = await Promise.all([
      this.plans.forWorkers(this.prisma, ids),
      this.prisma.payment.findMany({
        where: { workerId: { in: ids }, voidedAt: null },
        include: {
          worker: { select: { id: true, code: true, name: true } },
          voidedBy: { select: { id: true, fullName: true } },
          createdBy: { select: { id: true, fullName: true } },
        },
        orderBy: [{ paidOn: 'asc' }, { code: 'asc' }],
      }),
      this.prisma.expense.findMany({
        where: { workerId: { in: ids }, deletedAt: null },
        include: { worker: { select: { id: true, code: true, name: true } } },
        orderBy: [{ incurredOn: 'asc' }, { code: 'asc' }],
      }),
    ]);

    const ctx = { today, alertDays: iqamaAlertDays };
    const data = {
      company,
      generatedOn: today,
      workers: rows.map((r) => toWorkerDto(r, plans.get(r.id)!, ctx)),
      payments: payments.map(toPaymentDto),
      expenses: expenses.map(toExpenseDto),
    };
    await this.audit.record(this.prisma, {
      actorId: me.id,
      action: 'report.export',
      entityType: 'report',
      summary: `Exported report data (${code ?? 'all nationalities'}): ${data.workers.length} workers, ${data.payments.length} payments, ${data.expenses.length} expenses`,
      changes: { nationality: code ?? null, workers: data.workers.length, payments: data.payments.length, expenses: data.expenses.length },
      ip,
    });
    return data;
  }
}
