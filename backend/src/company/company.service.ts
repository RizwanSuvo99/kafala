import { Inject, Injectable } from '@nestjs/common';
import { AuditService, diff } from '../audit/audit.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { UpdateCompanyDto } from './dto/update-company.dto.js';

export interface Company {
  name: string;
  type: string;
  unifiedNumber: string;
}

const FIELDS = ['name', 'type', 'unifiedNumber'] as const;

@Injectable()
export class CompanyService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async get(): Promise<Company> {
    const c = await this.prisma.companyProfile.findUnique({ where: { id: 1 } });
    if (!c) throw new Error('company_profile row 1 is missing');
    return { name: c.name, type: c.legalType, unifiedNumber: c.unifiedNumber };
  }

  async update(actorId: string, dto: UpdateCompanyDto, ip: string | null): Promise<Company> {
    return this.prisma.tx(async (tx) => {
      const row = await tx.companyProfile.findUnique({ where: { id: 1 } });
      if (!row) throw new Error('company_profile row 1 is missing');
      const before: Company = { name: row.name, type: row.legalType, unifiedNumber: row.unifiedNumber };
      const next: Company = {
        name: dto.name ?? before.name,
        type: dto.type ?? before.type,
        unifiedNumber: dto.unifiedNumber ?? before.unifiedNumber,
      };
      const changes = diff(before as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>, FIELDS);
      // An empty or unchanged PATCH changes nothing and writes no audit row.
      if (Object.keys(changes).length === 0) return before;
      const updated = await tx.companyProfile.update({
        where: { id: 1 },
        data: { name: dto.name, legalType: dto.type, unifiedNumber: dto.unifiedNumber },
      });
      const after: Company = { name: updated.name, type: updated.legalType, unifiedNumber: updated.unifiedNumber };
      await this.audit.record(tx, {
        actorId,
        action: 'company.update',
        entityType: 'company',
        entityId: '1',
        summary: `Updated company details: ${after.name}`,
        changes,
        ip,
      });
      return after;
    });
  }
}
