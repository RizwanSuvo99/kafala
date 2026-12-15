import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { ok, paginated } from '../common/envelope.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { PaymentQueryDto } from './dto/query-payment.dto.js';
import { UpdatePaymentDto } from './dto/update-payment.dto.js';
import { VoidPaymentDto } from './dto/void-payment.dto.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermissions('payments:read')
  async list(@CurrentUser() me: AuthUser, @Query() q: PaymentQueryDto) {
    const { items, total, totalAmount } = await this.payments.list(q, me);
    const env = paginated(items, total, q);
    return { ...env, meta: { ...env.meta, totalAmount } };
  }

  @Get(':idOrCode')
  @RequirePermissions('payments:read')
  async get(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string) {
    return ok(await this.payments.get(key, me));
  }

  @Post()
  @RequirePermissions('payments:create')
  async create(
    @CurrentUser() me: AuthUser,
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { payment, replayed } = await this.payments.create(me, dto, key, req.ip ?? null);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return ok(payment);
  }

  @Patch(':idOrCode')
  @RequirePermissions('payments:update')
  async update(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Body() dto: UpdatePaymentDto, @Req() req: Request) {
    return ok(await this.payments.update(me, key, dto, req.ip ?? null));
  }

  @Post(':idOrCode/void')
  @HttpCode(200)
  @RequirePermissions('payments:void')
  async void(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Body() dto: VoidPaymentDto, @Req() req: Request) {
    return ok(await this.payments.void(me, key, dto, req.ip ?? null));
  }
}
