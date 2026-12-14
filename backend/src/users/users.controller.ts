import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { ok, paginated } from '../common/envelope.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateStatusDto } from './dto/status.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UsersQueryDto } from './dto/users-query.dto.js';
import { UsersService } from './users.service.js';

@ApiTags('users')
@ApiBearerAuth()
@RequirePermissions('users:manage')
@Controller('users')
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  async list(@Query() q: UsersQueryDto) {
    const { items, total } = await this.users.list(q);
    return paginated(items, total, q);
  }

  @Post()
  async create(
    @CurrentUser() me: AuthUser,
    @Body() dto: CreateUserDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return ok(await this.users.create(me.id, dto, req.ip ?? null));
  }

  @Patch(':id')
  async update(
    @CurrentUser() me: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @Req() req: Request,
  ) {
    return ok(await this.users.update(me.id, id, dto, req.ip ?? null));
  }

  @Patch(':id/status')
  async status(
    @CurrentUser() me: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStatusDto,
    @Req() req: Request,
  ) {
    return ok(await this.users.setStatus(me.id, id, dto.status, req.ip ?? null));
  }

  @Post(':id/reset-password-link')
  @HttpCode(201)
  async resetLink(
    @CurrentUser() me: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return ok({ link: await this.users.createResetLink(me.id, id, req.ip ?? null) });
  }
}
