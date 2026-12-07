import { Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createTimeEntrySchema,
  rejectTimesheetSchema,
  startTimerSchema,
  timeEntryListQuerySchema,
  timeReportQuerySchema,
  timesheetApprovalsQuerySchema,
  timesheetQuerySchema,
  updateTimeEntrySchema,
  type CreateTimeEntryInput,
  type RejectTimesheetInput,
  type StartTimerInput,
  type TimeEntryListQuery,
  type TimeReportQuery,
  type TimesheetApprovalsQuery,
  type TimesheetQuery,
  type UpdateTimeEntryInput,
} from '@splec/shared';
import { z } from 'zod';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import {
  ApiZodBody,
  ApiZodQuery,
  IdParam,
  ZBody,
  ZQuery,
  ZodValidationPipe,
} from '../../core/validation/zod';
import { TimeEntriesService } from './time-entries.service';
import { TimeReportsService } from './time-reports.service';
import { TimesheetsService } from './timesheets.service';

/** `:weekStart` — any date of the week (YYYY-MM-DD); normalised to that week's Monday. */
const WeekParam = () => Param('weekStart', new ZodValidationPipe(z.iso.date()));

@ApiTags('Time tracking')
@Controller('time')
export class TimeController {
  constructor(
    private readonly entries: TimeEntriesService,
    private readonly timesheets: TimesheetsService,
    private readonly reports: TimeReportsService,
  ) {}

  // ─────────────────────────── Entries ───────────────────────────

  @Get('entries')
  @RequireAnyPermission('time.track', 'time.view_all')
  @ApiOperation({ summary: 'Time entries — your own by default; memberId / all=true need time.view_all' })
  @ApiZodQuery(timeEntryListQuerySchema)
  listEntries(@ZQuery(timeEntryListQuerySchema) q: TimeEntryListQuery) {
    return this.entries.list(q);
  }

  @Post('entries')
  @RequirePermissions('time.track')
  @ApiOperation({ summary: 'Log time manually (date + start/end time, or a duration)' })
  @ApiZodBody(createTimeEntrySchema)
  createEntry(@ZBody(createTimeEntrySchema) body: CreateTimeEntryInput) {
    return this.entries.create(body);
  }

  @Patch('entries/:id')
  @RequireAnyPermission('time.track', 'time.view_all')
  @ApiOperation({
    summary:
      'Edit an entry (own, or anyone’s with time.view_all + time.approve); 409 when its week is locked',
  })
  @ApiZodBody(updateTimeEntrySchema)
  updateEntry(@IdParam() id: string, @ZBody(updateTimeEntrySchema) body: UpdateTimeEntryInput) {
    return this.entries.update(id, body);
  }

  @Delete('entries/:id')
  @HttpCode(204)
  @RequireAnyPermission('time.track', 'time.view_all')
  async deleteEntry(@IdParam() id: string) {
    await this.entries.remove(id);
  }

  // ─────────────────────────── Timer ───────────────────────────

  @Get('timer')
  @RequirePermissions('time.track')
  @ApiOperation({ summary: 'Your running timer (running: null when none) and the server time' })
  timer() {
    return this.entries.timer();
  }

  @Post('timer/start')
  @HttpCode(200)
  @RequirePermissions('time.track')
  @ApiOperation({ summary: 'Start a timer (stops the one already running)' })
  @ApiZodBody(startTimerSchema)
  startTimer(@ZBody(startTimerSchema) body: StartTimerInput) {
    return this.entries.start(body);
  }

  @Post('timer/stop')
  @HttpCode(200)
  @RequirePermissions('time.track')
  @ApiOperation({
    summary: 'Stop the running timer (rounded up to the minute; capped at 16h with a warning)',
  })
  stopTimer() {
    return this.entries.stop();
  }

  // ─────────────────────────── Timesheets ───────────────────────────

  @Get('approvals')
  @RequirePermissions('time.approve')
  @ApiOperation({ summary: 'Timesheets you may decide (SUBMITTED by default)' })
  @ApiZodQuery(timesheetApprovalsQuerySchema)
  approvals(@ZQuery(timesheetApprovalsQuerySchema) q: TimesheetApprovalsQuery) {
    return this.timesheets.approvals(q);
  }

  @Get('timesheets/:weekStart')
  @RequireAnyPermission('time.track', 'time.view_all', 'time.approve')
  @ApiOperation({ summary: 'Week grid (days × projects) with totals, status and allowed actions' })
  @ApiZodQuery(timesheetQuerySchema)
  timesheet(@WeekParam() weekStart: string, @ZQuery(timesheetQuerySchema) q: TimesheetQuery) {
    return this.timesheets.get(weekStart, q);
  }

  @Post('timesheets/:weekStart/submit')
  @HttpCode(200)
  @RequirePermissions('time.track')
  @ApiOperation({ summary: 'Submit your week for approval (locks its entries)' })
  submit(@WeekParam() weekStart: string) {
    return this.timesheets.submit(weekStart);
  }

  @Post('timesheets/:id/approve')
  @HttpCode(200)
  @RequirePermissions('time.approve')
  approve(@IdParam() id: string) {
    return this.timesheets.approve(id);
  }

  @Post('timesheets/:id/reject')
  @HttpCode(200)
  @RequirePermissions('time.approve')
  @ApiZodBody(rejectTimesheetSchema)
  reject(@IdParam() id: string, @ZBody(rejectTimesheetSchema) body: RejectTimesheetInput) {
    return this.timesheets.reject(id, body);
  }

  @Post('timesheets/:id/reopen')
  @HttpCode(200)
  @RequireAnyPermission('time.track', 'time.approve')
  @ApiOperation({ summary: 'Back to draft — approvers and the owner; members can withdraw a submitted week' })
  reopen(@IdParam() id: string) {
    return this.timesheets.reopen(id);
  }

  // ─────────────────────────── Reports ───────────────────────────

  @Get('reports')
  @RequireAnyPermission('time.track', 'time.view_all')
  @ApiOperation({
    summary: 'Time report grouped by project, member, task or client (own time only without time.view_all)',
  })
  @ApiZodQuery(timeReportQuerySchema)
  report(@ZQuery(timeReportQuerySchema) q: TimeReportQuery) {
    return this.reports.report(q);
  }
}
