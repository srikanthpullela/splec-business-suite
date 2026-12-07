import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { TimeAccess } from './time-access';
import { TimeController } from './time.controller';
import { TimeEntriesService } from './time-entries.service';
import { TimeReportsService } from './time-reports.service';
import { TimesheetsService } from './timesheets.service';

/** Phase 4 — time tracking: timers, manual entries, weekly timesheets with approvals, reports. */
@Module({
  imports: [DeliveryModule],
  controllers: [TimeController],
  providers: [TimeAccess, TimeEntriesService, TimesheetsService, TimeReportsService],
  exports: [TimeEntriesService],
})
export class TimeModule {}
