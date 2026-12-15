import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { FinanceModule } from '../finance/finance.module.js';
import { WorkersModule } from '../workers/workers.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [FinanceModule, WorkersModule],
  controllers: [PaymentsController],
  // Same token as AuthModule: overriding CLOCK in tests replaces every instance.
  providers: [PaymentsService, { provide: CLOCK, useValue: systemClock }],
})
export class PaymentsModule {}
