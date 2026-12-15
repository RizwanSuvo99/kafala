import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { ROLE_KEYS } from './permissions.js';

export interface RoleView {
  key: string;
  name: string;
  permissions: string[];
}

@Injectable()
export class RolesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(): Promise<RoleView[]> {
    const rows = await this.prisma.role.findMany({
      include: { permissions: { include: { permission: true } } },
    });
    return rows
      .map((r) => ({
        key: r.key,
        name: r.name,
        permissions: r.permissions.map((rp) => rp.permission.key).sort(),
      }))
      .sort(
        (a, b) =>
          ROLE_KEYS.indexOf(a.key as never) - ROLE_KEYS.indexOf(b.key as never),
      );
  }
}
