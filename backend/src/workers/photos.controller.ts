import { Controller, Delete, Get, Headers, HttpCode, Inject, Param, Put, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { PhotosService } from './photos.service.js';

@ApiTags('workers')
@ApiBearerAuth()
@Controller('workers/:idOrCode/photo')
export class PhotosController {
  constructor(@Inject(PhotosService) private readonly photos: PhotosService) {}

  @Get()
  @RequirePermissions('workers:read')
  async get(@Param('idOrCode') key: string, @CurrentUser() me: AuthUser, @Res() res: Response) {
    const { mime, data } = await this.photos.get(key, me);
    res
      .status(200)
      .set({ 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(data.length) })
      .end(data);
  }

  @Put()
  @HttpCode(204)
  @RequirePermissions('workers:update')
  async put(
    @CurrentUser() me: AuthUser,
    @Param('idOrCode') key: string,
    @Headers('content-type') contentType: string | undefined,
    @Req() req: Request,
  ): Promise<void> {
    await this.photos.put(me, key, contentType, req.body, req.ip ?? null);
  }

  @Delete()
  @HttpCode(204)
  @RequirePermissions('workers:update')
  async remove(@CurrentUser() me: AuthUser, @Param('idOrCode') key: string, @Req() req: Request): Promise<void> {
    await this.photos.remove(me, key, req.ip ?? null);
  }
}
