import { Body, Controller, Get, Inject, Patch, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { ok } from '../common/envelope.js';
import { CompanyService } from './company.service.js';
import { UpdateCompanyDto } from './dto/update-company.dto.js';

@ApiTags('company')
@ApiBearerAuth()
@Controller('company')
export class CompanyController {
  constructor(@Inject(CompanyService) private readonly company: CompanyService) {}

  @Get()
  @RequirePermissions('company:read')
  async get() {
    return ok(await this.company.get());
  }

  @Patch()
  @RequirePermissions('company:update')
  async update(@CurrentUser() me: AuthUser, @Body() dto: UpdateCompanyDto, @Req() req: Request) {
    return ok(await this.company.update(me.id, dto, req.ip ?? null));
  }
}
