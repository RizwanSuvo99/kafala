import { Controller, Get, Inject } from '@nestjs/common';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { RolesService } from './roles.service.js';

@Controller('roles')
export class RolesController {
  constructor(@Inject(RolesService) private readonly roles: RolesService) {}

  @Get()
  @RequirePermissions('users:manage')
  async list() {
    return { data: await this.roles.list() };
  }
}
