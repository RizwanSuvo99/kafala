import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { AdminController } from './admin.controller.js';
import { BackupService } from './backup.service.js';
import { ImportService } from './import.service.js';
import { SampleResetService } from './sample-reset.service.js';

@Module({
  controllers: [AdminController],
  // Same token as the other modules: overriding CLOCK in tests replaces every instance.
  providers: [BackupService, ImportService, SampleResetService, { provide: CLOCK, useValue: systemClock }],
})
export class AdminModule {}
