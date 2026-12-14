import { BadRequestException, Controller, Get, Inject, Query } from '@nestjs/common';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { paginated } from '../common/envelope.js';
import { AuditService } from './audit.service.js';
import { AuditQueryDto } from './dto/audit-query.dto.js';

function isRealDate(ymd: string): boolean {
  const d = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

@Controller('audit')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('audit:read')
  async list(@Query() q: AuditQueryDto) {
    const fields: Record<string, string> = {};
    if (q.from && !isRealDate(q.from)) fields.from = 'Enter a date.';
    if (q.to && !isRealDate(q.to)) fields.to = 'Enter a date.';
    if (!fields.from && !fields.to && q.from && q.to && q.from > q.to)
      fields.to = 'The end date must be on or after the start date.';
    if (Object.keys(fields).length > 0)
      throw new BadRequestException({ message: 'Invalid date range.', fields });
    // The sort is fixed (newest first); a client-supplied `sort` is ignored.
    q.sort = '-at';
    const { items, total } = await this.audit.list(q, q.skip, q.pageSize);
    return paginated(items, total, q);
  }
}
