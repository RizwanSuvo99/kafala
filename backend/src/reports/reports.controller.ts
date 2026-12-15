import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { ok } from '../common/envelope.js';
import { ExportQueryDto } from './reports.query.dto.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Get('summary')
  @RequirePermissions('reports:read')
  async summary() {
    return ok(await this.reports.summary());
  }

  @Get('export-data')
  @RequirePermissions('reports:export')
  async exportData(@CurrentUser() me: AuthUser, @Query() q: ExportQueryDto, @Req() req: Request) {
    return ok(await this.reports.exportData(me, q.nationality, req.ip ?? null));
  }
}
