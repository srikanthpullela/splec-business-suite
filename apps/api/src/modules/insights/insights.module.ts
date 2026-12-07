import { Module } from '@nestjs/common';
import { AuditLogsService } from './audit-logs.service';
import { DashboardService } from './dashboard.service';
import { AuditLogsController, DashboardController, NotificationsController, SearchController } from './insights.controller';
import { NotificationAutomation } from './notification-automation.service';
import { NotificationsService } from './notifications.service';
import { SearchService } from './search.service';

/** Dashboard, notifications (+ event-driven automation), audit log viewer and global search. */
@Module({
  controllers: [DashboardController, NotificationsController, AuditLogsController, SearchController],
  providers: [DashboardService, NotificationsService, NotificationAutomation, AuditLogsService, SearchService],
  exports: [NotificationsService],
})
export class InsightsModule {}
