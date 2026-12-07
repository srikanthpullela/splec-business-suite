import { Controller, Delete, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  auditLogQuerySchema,
  dashboardLayoutSchema,
  dashboardQuerySchema,
  notificationListQuerySchema,
  searchQuerySchema,
  type AuditLogQuery,
  type DashboardLayout,
  type DashboardQuery,
  type NotificationListQuery,
  type SearchQuery,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { AuditLogsService } from './audit-logs.service';
import { DashboardService } from './dashboard.service';
import { NotificationsService } from './notifications.service';
import { SearchService } from './search.service';

@ApiTags('Dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  @RequirePermissions('dashboard.view')
  @ApiZodQuery(dashboardQuerySchema)
  summary(@ZQuery(dashboardQuerySchema) q: DashboardQuery) {
    return this.dashboard.summary(q);
  }

  @Get('layout')
  @RequirePermissions('dashboard.view')
  layout() {
    return this.dashboard.getLayout();
  }

  @Put('layout')
  @RequirePermissions('dashboard.view')
  @ApiZodBody(dashboardLayoutSchema)
  saveLayout(@ZBody(dashboardLayoutSchema) body: DashboardLayout) {
    return this.dashboard.saveLayout(body);
  }
}

/** Every company member can manage their own notifications. */
@ApiTags('Notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiZodQuery(notificationListQuerySchema)
  list(@ZQuery(notificationListQuerySchema) q: NotificationListQuery) {
    return this.notifications.list(q);
  }

  @Get('unread-count')
  unreadCount() {
    return this.notifications.unreadCount();
  }

  @Post('read-all')
  @HttpCode(200)
  readAll() {
    return this.notifications.markAllRead();
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@IdParam() id: string) {
    return this.notifications.markRead(id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@IdParam() id: string) {
    await this.notifications.remove(id);
  }
}

@ApiTags('Audit logs')
@Controller('audit-logs')
export class AuditLogsController {
  constructor(private readonly audit: AuditLogsService) {}

  @Get()
  @RequirePermissions('audit.view')
  @ApiZodQuery(auditLogQuerySchema)
  list(@ZQuery(auditLogQuerySchema) q: AuditLogQuery) {
    return this.audit.list(q);
  }

  @Get('filters')
  @RequirePermissions('audit.view')
  filters() {
    return this.audit.filters();
  }
}

/** Global search — any member of the active company; results are filtered by permission. */
@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @ApiZodQuery(searchQuerySchema)
  find(@ZQuery(searchQuerySchema) q: SearchQuery) {
    return this.search.search(q.q);
  }
}
