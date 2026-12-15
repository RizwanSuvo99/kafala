import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../generated/prisma/client.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { resetEmailEnabled } from '../auth/mailer.js';

export interface Settings {
  installmentAmount: number;
  iqamaAlertDays: number;
  sampleResetEnabled: boolean;
}

@Injectable()
export class SettingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  /** Reads the single settings row (id = 1), on `tx` when given. */
  async get(tx?: Prisma.TransactionClient): Promise<Settings> {
    const db = tx ?? this.prisma;
    const s = await db.appSettings.findUnique({ where: { id: 1 } });
    if (!s) throw new Error('app_settings row 1 is missing');
    return {
      installmentAmount: s.installmentAmount.toNumber(),
      iqamaAlertDays: s.iqamaAlertDays,
      sampleResetEnabled: this.sampleResetEnabled(),
    };
  }

  /**
   * GET /settings: the settings plus two session-wide flags the UI loads once with its reference data.
   * - resetEmailEnabled: false when production runs without SMTP (no reset email is sent; ask an admin).
   * - hasSampleData: any non-archived worker marked as sample data (same rule as the dashboard), for the banner.
   */
  async forClient(): Promise<Settings & { resetEmailEnabled: boolean; hasSampleData: boolean }> {
    const settings = await this.get();
    const rows = await this.prisma.$queryRaw<{ any: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM workers WHERE archived_at IS NULL AND record_status = 'sample') AS any`;
    return { ...settings, resetEmailEnabled: this.resetEmailEnabled(), hasSampleData: rows[0]?.any === true };
  }

  resetEmailEnabled(): boolean {
    return resetEmailEnabled({
      NODE_ENV: this.config.get('NODE_ENV', { infer: true }),
      SMTP_URL: this.config.get('SMTP_URL', { infer: true }),
    });
  }

  sampleResetEnabled(): boolean {
    return (
      this.config.get('NODE_ENV', { infer: true }) !== 'production' &&
      this.config.get('ALLOW_SAMPLE_RESET', { infer: true }) === true
    );
  }
}
