import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { ok, paginated } from '../common/envelope.js';
import { CreateExpenseDto } from './dto/create-expense.dto.js';
import { ExpenseQueryDto } from './dto/query-expense.dto.js';
import { UpdateExpenseDto } from './dto/update-expense.dto.js';
import { ExpensesService } from './expenses.service.js';

@ApiTags('expenses')
@ApiBearerAuth()
@Controller('expenses')
export class ExpensesController {
  constructor(@Inject(ExpensesService) private readonly expenses: ExpensesService) {}

  @Get()
  @RequirePermissions('expenses:read')
  async list(@CurrentUser() me: AuthUser, @Query() q: ExpenseQueryDto) {
    const { items, total, totalAmount } = await this.expenses.list(q, me);
    const env = paginated(items, total, q);
    return { ...env, meta: { ...env.meta, totalAmount } };
  }

  @Get(':idOrCode')
  @RequirePermissions('expenses:read')
  async get(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string) {
    return ok(await this.expenses.get(key, me));
  }

  @Post()
  @RequirePermissions('expenses:create')
  async create(@CurrentUser() me: AuthUser, @Body() dto: CreateExpenseDto, @Req() req: Request) {
    return ok(await this.expenses.create(me, dto, req.ip ?? null));
  }

  @Patch(':idOrCode')
  @RequirePermissions('expenses:update')
  async update(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Body() dto: UpdateExpenseDto, @Req() req: Request) {
    return ok(await this.expenses.update(me, key, dto, req.ip ?? null));
  }

  @Delete(':idOrCode')
  @HttpCode(204)
  @RequirePermissions('expenses:delete')
  async remove(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Req() req: Request): Promise<void> {
    await this.expenses.remove(me, key, req.ip ?? null);
  }
}
