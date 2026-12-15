import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../generated/prisma/client.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';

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

  sampleResetEnabled(): boolean {
    return (
      this.config.get('NODE_ENV', { infer: true }) !== 'production' &&
      this.config.get('ALLOW_SAMPLE_RESET', { infer: true }) === true
    );
  }
}
