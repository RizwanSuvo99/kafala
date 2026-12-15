import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { todayIn } from '../common/dates.js';
import { toWire } from '../common/enums.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { toWorkerFields, ymd } from '../workers/worker.mapper.js';

/**
 * Backup file format v2 (GET /admin/backup, POST /admin/import). Wire names and enum strings as in the API.
 * Payments and expenses reference their worker by code in `workerId` (as v1 did, and as POST /payments accepts).
 * Never contains users, password hashes, tokens or audit rows.
 */
export interface V2Worker extends ReturnType<typeof toWorkerFields> {
  code: string;
  verifiedAt: string | null;
  archivedAt: string | null;
  /** `data:image/(jpeg|png|webp);base64,…` or null. */
  photo: string | null;
}
export interface V2Payment {
  code: string;
  workerId: string;
  amount: number;
  date: string;
  method: string;
  reference: string | null;
  note: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}
export interface V2Expense {
  code: string;
  workerId: string;
  category: string;
  amount: number;
  date: string;
  status: string;
  note: string | null;
  deletedAt: string | null;
}
export interface V2Payload {
  version: 2;
  exportedAt: string;
  company: { name: string; type: string; unifiedNumber: string };
  settings: { installmentAmount: number; iqamaAlertDays: number };
  workers: V2Worker[];
  payments: V2Payment[];
  expenses: V2Expense[];
}

/** W2 < W10 < W100: shorter codes first, then lexical (codes are zero-padded per width). */
export const byCode = (a: { code: string }, b: { code: string }) => a.code.length - b.code.length || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
const iso = (d: Date | null) => (d ? d.toISOString() : null);

@Injectable()
export class BackupService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async create(me: AuthUser, ip: string | null): Promise<{ filename: string; payload: V2Payload }> {
    const now = this.clock.now();
    const today = todayIn(this.config.get('APP_TIMEZONE', { infer: true }) ?? 'Asia/Riyadh', now);
    // One snapshot: a repeatable-read transaction so rows added mid-export cannot appear half-way.
    const [company, settings, workers, payments, expenses] = await this.prisma.$transaction(
      [
        this.prisma.companyProfile.findUniqueOrThrow({ where: { id: 1 } }),
        this.prisma.appSettings.findUniqueOrThrow({ where: { id: 1 } }),
        this.prisma.worker.findMany({ include: { photo: true } }),
        this.prisma.payment.findMany({ include: { worker: { select: { code: true } } } }),
        this.prisma.expense.findMany({ include: { worker: { select: { code: true } } } }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );

    const payload: V2Payload = {
      version: 2,
      exportedAt: now.toISOString(),
      company: { name: company.name, type: company.legalType, unifiedNumber: company.unifiedNumber },
      settings: { installmentAmount: settings.installmentAmount.toNumber(), iqamaAlertDays: settings.iqamaAlertDays },
      workers: workers.sort(byCode).map((w) => ({
        code: w.code,
        ...toWorkerFields(w),
        verifiedAt: iso(w.verifiedAt),
        archivedAt: iso(w.archivedAt),
        photo: w.photo ? `data:${w.photo.mime};base64,${Buffer.from(w.photo.data).toString('base64')}` : null,
      })),
      payments: payments.sort(byCode).map((p) => ({
        code: p.code,
        workerId: p.worker.code,
        amount: p.amount.toNumber(),
        date: ymd(p.paidOn),
        method: toWire.method(p.method),
        reference: p.reference,
        note: p.note,
        voidedAt: iso(p.voidedAt),
        voidReason: p.voidReason,
      })),
      expenses: expenses.sort(byCode).map((x) => ({
        code: x.code,
        workerId: x.worker.code,
        category: toWire.category(x.category),
        amount: x.amount.toNumber(),
        date: ymd(x.incurredOn),
        status: toWire.expenseStatus(x.status),
        note: x.note,
        deletedAt: iso(x.deletedAt),
      })),
    };

    await this.audit.record(this.prisma, {
      actorId: me.id,
      action: 'admin.backup',
      entityType: 'admin',
      summary: `Downloaded a backup: ${workers.length} workers, ${payments.length} payments, ${expenses.length} expenses`,
      changes: { workers: workers.length, payments: payments.length, expenses: expenses.length },
      ip,
    });
    return { filename: `backup-${today}.json`, payload };
  }
}
