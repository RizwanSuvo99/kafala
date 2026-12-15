import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { loadSample } from '../database/sample.js';
import { SettingsService } from '../settings/settings.service.js';
import { ADMIN_LOCK, type ImportCounts } from './import.service.js';

export const SAMPLE_RESET_OFF = 'Sample reset is not available on this server.';

@Injectable()
export class SampleResetService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * Dev/demo tool: wipes workers, photos, payments and expenses (never users, roles, permissions, tokens or the
   * audit log), restarts the three code sequences and reloads the sample data, all in one transaction.
   */
  async reset(me: AuthUser, ip: string | null): Promise<ImportCounts> {
    // Same gate as GET /settings `sampleResetEnabled`: ALLOW_SAMPLE_RESET=true and NODE_ENV !== 'production'.
    if (!this.settings.sampleResetEnabled()) throw new ForbiddenException(SAMPLE_RESET_OFF);
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${ADMIN_LOCK}::bigint)`;
        // Lock `workers` first: payment, expense and worker transactions lock a worker row before they touch
        // payments/expenses, so taking the tables in any other order can deadlock with an in-flight write (40P01).
        await tx.$executeRawUnsafe('LOCK TABLE "public"."workers" IN ACCESS EXCLUSIVE MODE');
        // No CASCADE: if another table ever references these, this fails instead of silently wiping it.
        await tx.$executeRawUnsafe('TRUNCATE TABLE "public"."workers", "public"."worker_photos", "public"."payments", "public"."expenses"');
        for (const seq of ['worker_code_seq', 'payment_code_seq', 'expense_code_seq']) {
          await tx.$queryRawUnsafe(`SELECT setval('"public"."${seq}"', 1, false)::text AS v`);
        }
        await loadSample(tx);
        const counts = {
          workers: await tx.worker.count(),
          payments: await tx.payment.count(),
          expenses: await tx.expense.count(),
        };
        await this.audit.record(tx, {
          actorId: me.id,
          action: 'admin.sample_reset',
          entityType: 'admin',
          summary: `Reset to sample data: ${counts.workers} workers, ${counts.payments} payments, ${counts.expenses} expenses`,
          changes: counts,
          ip,
        });
        return counts;
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
  }
}
