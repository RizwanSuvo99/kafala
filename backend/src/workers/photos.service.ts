import { ConflictException, Inject, Injectable, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
import { sniffImage } from '../common/image.js';
import { PrismaService } from '../database/prisma.service.js';
import { WorkersService } from './workers.service.js';

const BAD_TYPE = 'Upload a JPEG, PNG or WebP image.';

@Injectable()
export class PhotosService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WorkersService) private readonly workers: WorkersService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async get(key: string, user: AuthUser) {
    const { id } = await this.workers.resolve(this.prisma, key, user);
    const photo = await this.prisma.workerPhoto.findUnique({ where: { workerId: id } });
    if (!photo) throw new NotFoundException('No photo.');
    return { mime: photo.mime, data: Buffer.from(photo.data) };
  }

  async put(me: AuthUser, key: string, contentType: string | undefined, body: unknown, ip: string | null) {
    const declared = (contentType ?? '').split(';')[0].trim().toLowerCase();
    if (!Buffer.isBuffer(body) || body.length === 0) throw new UnsupportedMediaTypeException(BAD_TYPE);
    const sniffed = sniffImage(body);
    if (!sniffed || sniffed !== declared) throw new UnsupportedMediaTypeException(BAD_TYPE);
    await this.prisma.tx(async (tx) => {
      const { id } = await this.workers.resolve(tx, key, me);
      const w = await tx.worker.findUniqueOrThrow({ where: { id }, select: { code: true, archivedAt: true } });
      if (w.archivedAt) throw new ConflictException('Restore this worker before editing.');
      const data = new Uint8Array(body);
      await tx.workerPhoto.upsert({
        where: { workerId: id },
        create: { workerId: id, mime: sniffed, data },
        update: { mime: sniffed, data },
      });
      await tx.worker.update({ where: { id }, data: { updatedAt: new Date(), updatedById: me.id } });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'worker.photo_updated',
        entityType: 'worker',
        entityId: id,
        summary: `Updated photo of worker ${w.code}`,
        changes: { photo: { mime: sniffed, size: body.length } },
        ip,
      });
    });
  }

  async remove(me: AuthUser, key: string, ip: string | null) {
    await this.prisma.tx(async (tx) => {
      const { id } = await this.workers.resolve(tx, key, me);
      const w = await tx.worker.findUniqueOrThrow({ where: { id }, select: { code: true, archivedAt: true } });
      if (w.archivedAt) throw new ConflictException('Restore this worker before editing.');
      const { count } = await tx.workerPhoto.deleteMany({ where: { workerId: id } });
      if (count === 0) return;
      await tx.worker.update({ where: { id }, data: { updatedAt: new Date(), updatedById: me.id } });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'worker.photo_removed',
        entityType: 'worker',
        entityId: id,
        summary: `Removed photo of worker ${w.code}`,
        ip,
      });
    });
  }
}
