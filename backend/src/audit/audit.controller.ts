import { Controller, Get, Inject, Query } from '@nestjs/common';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { paginated } from '../common/envelope.js';
import { AuditService } from './audit.service.js';
import { AuditQueryDto } from './dto/audit-query.dto.js';

@Controller('audit')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('audit:read')
  async list(@Query() q: AuditQueryDto) {
    // The sort is fixed (newest first); a client-supplied `sort` is ignored.
    q.sort = '-at';
    const { items, total } = await this.audit.list(q, q.skip, q.pageSize);
    return paginated(items, total, q);
  }
}
