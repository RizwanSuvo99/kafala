import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { CompanyModule } from '../company/company.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [FinanceModule, CompanyModule],
  controllers: [ReportsController],
  // Same token as the other modules: overriding CLOCK in tests replaces every instance.
  providers: [ReportsService, { provide: CLOCK, useValue: systemClock }],
})
export class ReportsModule {}
