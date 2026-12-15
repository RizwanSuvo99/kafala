import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { ok, paginated } from '../common/envelope.js';
import { CreateWorkerDto } from './dto/create-worker.dto.js';
import { UpdateAmountDto } from './dto/update-amount.dto.js';
import { UpdateWorkerDto } from './dto/update-worker.dto.js';
import { WorkerQueryDto } from './dto/worker-query.dto.js';
import { WorkersService } from './workers.service.js';

@ApiTags('workers')
@ApiBearerAuth()
@Controller('workers')
export class WorkersController {
  constructor(@Inject(WorkersService) private readonly workers: WorkersService) {}

  @Get()
  @RequirePermissions('workers:read')
  async list(@Query() q: WorkerQueryDto, @CurrentUser() me: AuthUser) {
    const { items, total } = await this.workers.list(q, me);
    return paginated(items, total, q);
  }

  @Post()
  @RequirePermissions('workers:create')
  async create(@CurrentUser() me: AuthUser, @Body() dto: CreateWorkerDto, @Req() req: Request) {
    return ok(await this.workers.create(me, dto, req.ip ?? null));
  }

  @Get(':idOrCode')
  @RequirePermissions('workers:read')
  async get(@Param('idOrCode') key: string, @CurrentUser() me: AuthUser) {
    return ok(await this.workers.get(key, me));
  }

  @Get(':idOrCode/activity')
  @RequirePermissions('workers:read')
  async activity(@Param('idOrCode') key: string, @CurrentUser() me: AuthUser) {
    return ok(await this.workers.activity(key, me));
  }

  @Patch(':idOrCode')
  @RequirePermissions('workers:update')
  async update(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Body() dto: UpdateWorkerDto, @Req() req: Request) {
    return ok(await this.workers.update(me, key, dto, req.ip ?? null));
  }

  @Patch(':idOrCode/amount')
  @RequirePermissions('workers:update-amount')
  async updateAmount(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Body() dto: UpdateAmountDto, @Req() req: Request) {
    return ok(await this.workers.updateAmount(me, key, dto, req.ip ?? null));
  }

  @Post(':idOrCode/archive')
  @HttpCode(200)
  @RequirePermissions('workers:archive')
  async archive(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Req() req: Request) {
    return ok(await this.workers.archive(me, key, req.ip ?? null));
  }

  @Post(':idOrCode/restore')
  @HttpCode(200)
  @RequirePermissions('workers:restore')
  async restore(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Req() req: Request) {
    return ok(await this.workers.restore(me, key, req.ip ?? null));
  }
}
