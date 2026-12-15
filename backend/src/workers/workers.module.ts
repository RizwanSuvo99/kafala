import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { PhotosController } from './photos.controller.js';
import { PhotosService } from './photos.service.js';
import { WorkersController } from './workers.controller.js';
import { WorkersService } from './workers.service.js';

@Module({ imports: [FinanceModule], controllers: [WorkersController, PhotosController], providers: [WorkersService, PhotosService], exports: [WorkersService] })
export class WorkersModule {}
