import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { WorkersController } from './workers.controller.js';
import { WorkersService } from './workers.service.js';

@Module({ imports: [FinanceModule], controllers: [WorkersController], providers: [WorkersService], exports: [WorkersService] })
export class WorkersModule {}
