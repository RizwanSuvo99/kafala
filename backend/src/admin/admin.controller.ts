import { Body, Controller, Get, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { ok } from '../common/envelope.js';
import { BackupService } from './backup.service.js';
import { ImportService } from './import.service.js';
import { SampleResetService } from './sample-reset.service.js';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(BackupService) private readonly backups: BackupService,
    @Inject(ImportService) private readonly imports: ImportService,
    @Inject(SampleResetService) private readonly samples: SampleResetService,
  ) {}

  /** Downloads `backup-YYYY-MM-DD.json` (format v2). */
  @Get('backup')
  @RequirePermissions('admin:backup')
  async backup(@CurrentUser() me: AuthUser, @Req() req: Request, @Res() res: Response): Promise<void> {
    const { filename, payload } = await this.backups.create(me, req.ip ?? null);
    res
      .status(200)
      .set({ 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' })
      .type('application/json')
      .send(JSON.stringify(payload, null, 2));
  }

  /** Imports a v1 (browser) or v2 backup into an empty database. The 20 MB JSON limit is set in app.setup.ts. */
  @Post('import')
  @RequirePermissions('admin:import')
  async import(@CurrentUser() me: AuthUser, @Body() body: unknown, @Req() req: Request) {
    return ok(await this.imports.import(me, body, req.ip ?? null));
  }

  @Post('sample-reset')
  @RequirePermissions('admin:sample-reset')
  async sampleReset(@CurrentUser() me: AuthUser, @Req() req: Request) {
    return ok(await this.samples.reset(me, req.ip ?? null));
  }
}
