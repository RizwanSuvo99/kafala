import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ok } from '../common/envelope.js';
import { PrismaService } from '../database/prisma.service.js';

@ApiTags('nationalities')
@ApiBearerAuth()
@Controller('nationalities')
export class NationalitiesController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const rows = await this.prisma.nationality.findMany({
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      select: { code: true, label: true, adjective: true, slug: true },
    });
    return ok(rows);
  }
}
