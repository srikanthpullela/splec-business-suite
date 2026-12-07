import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  MAX_ENTRY_MINUTES,
  TIMER_CAP_MINUTES,
  TIME_ENTRY_SORT_FIELDS,
  formatDuration,
  isoDateAddDays,
  timerDuration,
  weekStartOf,
  zonedDayStart,
  zonedIsoDate,
  type CreateTimeEntryInput,
  type Paginated,
  type StartTimerInput,
  type TimeEntryDto,
  type TimeEntryListQuery,
  type TimerStateDto,
  type TimesheetStatus,
  type UpdateTimeEntryInput,
} from '@splec/shared';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { conflict, forbidden, notFound } from '../../core/errors/app-errors';
import { DeliveryAccess } from '../delivery/delivery-access';
import { TimeAccess, type InstantRange } from './time-access';
import {
  entryInclude,
  isLocked,
  toEntryDto,
  weekKey,
  type EntryContext,
  type EntryRow,
} from './time.mappers';
import { dateValue, resolveTiming, type EntryTiming } from './time.utils';

const CAPPED_WARNING = `Your timer ran for more than ${TIMER_CAP_MINUTES / 60} hours, so it was capped at ${TIMER_CAP_MINUTES / 60}h. Edit the entry if you worked a different amount.`;
const LONG_RUNNING_WARNING = `This timer has been running for more than ${TIMER_CAP_MINUTES / 60} hours. When you stop it, it will be capped at ${TIMER_CAP_MINUTES / 60}h — adjust the entry afterwards if needed.`;
const EARLIEST_DATE = '2000-01-01';

export const badRequest = (message: string, code: string) => new BadRequestException({ message, code });

/** Start (inclusive) and end (exclusive) instants of a company-timezone week. */
export function weekRange(weekStart: string, tz: string): InstantRange {
  return { gte: zonedDayStart(weekStart, tz), lt: zonedDayStart(isoDateAddDays(weekStart, 7), tz) };
}

interface ResolvedRefs {
  projectId: string | null;
  taskId: string | null;
  /** Billable by default unless the project is NON_BILLABLE. */
  defaultBillable: boolean;
}

/** Manual time entries, the running timer, and derived task actual hours. */
@Injectable()
export class TimeEntriesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly access: TimeAccess,
    private readonly delivery: DeliveryAccess,
  ) {}

  // ─────────────────────────── Entries ───────────────────────────

  list(q: TimeEntryListQuery): Promise<Paginated<TimeEntryDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const memberId = q.memberId === 'me' ? me : q.memberId;
      if ((q.all || (memberId && memberId !== me)) && !auth.permissions.has('time.view_all')) {
        throw forbidden('You can only see your own time entries');
      }
      const where: Prisma.TimeEntryWhereInput = { tenantId };
      if (q.all) {
        if (memberId) where.membershipId = memberId;
      } else where.membershipId = memberId ?? me;
      if (q.from || q.to) {
        where.startedAt = {
          ...(q.from ? { gte: zonedDayStart(q.from, tz) } : {}),
          ...(q.to ? { lt: zonedDayStart(isoDateAddDays(q.to, 1), tz) } : {}),
        };
      }
      if (q.projectId) where.projectId = q.projectId === 'none' ? null : q.projectId;
      if (q.taskId) where.taskId = q.taskId;
      if (q.billable !== undefined) where.isBillable = q.billable;
      if (q.running !== undefined) where.endedAt = q.running ? null : { not: null };
      if (q.q) where.description = { contains: q.q, mode: 'insensitive' };
      const [rows, total] = await Promise.all([
        tx.timeEntry.findMany({
          where,
          include: entryInclude,
          orderBy: [orderBy(q.sort, TIME_ENTRY_SORT_FIELDS, { startedAt: 'desc' }), { id: 'asc' }],
          ...pageArgs(q),
        }),
        tx.timeEntry.count({ where }),
      ]);
      const ctx = await this.entryContext(tx, auth, tz, rows);
      return paginated(
        rows.map((r) => toEntryDto(r, ctx)),
        total,
        q,
      );
    });
  }

  create(input: CreateTimeEntryInput): Promise<TimeEntryDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const timing = resolveTiming(input, tz)!;
      this.assertTiming(timing, tz);
      const refs = await this.resolveRefs(tx, auth, input.projectId ?? null, input.taskId ?? null);
      const week = weekStartOf(timing.date);
      await this.access.lockWeek(tx, tenantId, me, week);
      await this.assertWeekOpen(tx, tenantId, me, week);
      await this.assertDailyLimit(tx, tenantId, me, timing, tz, null);
      const entry = await tx.timeEntry.create({
        data: {
          tenantId,
          membershipId: me,
          projectId: refs.projectId,
          taskId: refs.taskId,
          description: input.description ?? null,
          startedAt: timing.startedAt,
          endedAt: timing.endedAt,
          durationMinutes: timing.durationMinutes,
          isBillable: input.isBillable ?? refs.defaultBillable,
        },
      });
      await this.recomputeTaskHours(tx, tenantId, [refs.taskId]);
      return this.dto(tx, auth, tz, entry.id);
    });
  }

  update(id: string, input: UpdateTimeEntryInput): Promise<TimeEntryDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const entry = await this.editableEntry(tx, auth, id);
      const running = entry.endedAt === null;
      const timingTouched =
        input.date !== undefined ||
        input.startTime !== undefined ||
        input.endTime !== undefined ||
        input.durationMinutes !== undefined;
      if (running && timingTouched)
        throw badRequest('Stop the timer before changing its date or duration', 'TIMER_RUNNING');

      const timing = running
        ? null
        : resolveTiming(input, tz, {
            startedAt: entry.startedAt,
            durationMinutes: entry.durationMinutes ?? 0,
          });
      if (timing) this.assertTiming(timing, tz);
      const oldWeek = weekStartOf(zonedIsoDate(entry.startedAt, tz));
      const newWeek = timing ? weekStartOf(timing.date) : oldWeek;
      for (const w of [...new Set([oldWeek, newWeek])].sort())
        await this.access.lockWeek(tx, tenantId, entry.membershipId, w);
      await this.assertWeekOpen(tx, tenantId, entry.membershipId, oldWeek);
      if (newWeek !== oldWeek) await this.assertWeekOpen(tx, tenantId, entry.membershipId, newWeek);
      if (timing) await this.assertDailyLimit(tx, tenantId, entry.membershipId, timing, tz, entry.id);

      const projectChanged = input.projectId !== undefined;
      const taskChanged = input.taskId !== undefined;
      let refs: ResolvedRefs | null = null;
      if (projectChanged || taskChanged) {
        let nextTask = taskChanged ? (input.taskId ?? null) : entry.taskId;
        let nextProject = projectChanged ? (input.projectId ?? null) : entry.projectId;
        // Moving to another project drops a task of the old project; picking a task implies its project.
        if (projectChanged && !taskChanged && nextProject !== entry.projectId) nextTask = null;
        if (taskChanged && !projectChanged && nextTask) nextProject = null;
        refs = await this.resolveRefs(tx, auth, nextProject, nextTask);
      }
      const projectMoved = !!refs && refs.projectId !== entry.projectId;

      const data: Prisma.TimeEntryUncheckedUpdateInput = {
        description: input.description,
        isBillable: input.isBillable ?? (projectMoved ? refs!.defaultBillable : undefined),
      };
      if (refs) Object.assign(data, { projectId: refs.projectId, taskId: refs.taskId });
      if (timing)
        Object.assign(data, {
          startedAt: timing.startedAt,
          endedAt: timing.endedAt,
          durationMinutes: timing.durationMinutes,
        });
      if (newWeek !== oldWeek) data.timesheetId = null;
      const updated = await tx.timeEntry.update({ where: { id: entry.id }, data, include: entryInclude });
      await this.recomputeTaskHours(tx, tenantId, [entry.taskId, updated.taskId]);

      if (entry.membershipId !== auth.membershipId) {
        const view = (e: EntryRow) => ({
          date: zonedIsoDate(e.startedAt, tz),
          durationMinutes: e.durationMinutes,
          project: e.project?.code ?? null,
          task: e.task ? `${e.task.project.code}-${e.task.number}` : null,
          description: e.description,
          isBillable: e.isBillable,
        });
        await this.audit.record(tx, {
          action: 'time_entry.updated',
          entityType: 'time_entry',
          entityId: entry.id,
          summary:
            `Edited a time entry of ${entry.membership.user.firstName} ${entry.membership.user.lastName}`.trim(),
          changes: AuditService.diff(view(entry), view(updated)) as Prisma.InputJsonObject,
        });
      }
      return this.dto(tx, auth, tz, entry.id);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const entry = await this.editableEntry(tx, auth, id);
      const week = weekStartOf(zonedIsoDate(entry.startedAt, tz));
      await this.access.lockWeek(tx, tenantId, entry.membershipId, week);
      await this.assertWeekOpen(tx, tenantId, entry.membershipId, week);
      await tx.timeEntry.delete({ where: { id: entry.id } });
      await this.recomputeTaskHours(tx, tenantId, [entry.taskId]);
      if (entry.membershipId !== auth.membershipId) {
        await this.audit.record(tx, {
          action: 'time_entry.deleted',
          entityType: 'time_entry',
          entityId: entry.id,
          summary: `Deleted ${entry.durationMinutes ? `a ${formatDuration(entry.durationMinutes)}` : 'a running'} time entry of ${entry.membership.user.firstName} ${entry.membership.user.lastName} on ${zonedIsoDate(entry.startedAt, tz)}`,
        });
      }
    });
  }

  // ─────────────────────────── Timer ───────────────────────────

  timer(): Promise<TimerStateDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const now = new Date();
      const row = await tx.timeEntry.findFirst({
        where: { tenantId, membershipId: auth.membershipId!, endedAt: null },
        include: entryInclude,
        orderBy: { startedAt: 'desc' },
      });
      const running = row ? toEntryDto(row, await this.entryContext(tx, auth, tz, [row])) : null;
      const longRunning = !!row && now.getTime() - row.startedAt.getTime() > TIMER_CAP_MINUTES * 60_000;
      return {
        running,
        stopped: null,
        warning: longRunning ? LONG_RUNNING_WARNING : null,
        serverTime: now.toISOString(),
      };
    });
  }

  /** Starts a timer for the current user, stopping any timer that is already running. */
  start(input: StartTimerInput): Promise<TimerStateDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      await this.access.lockTimer(tx, tenantId, me);
      const { tz } = await this.access.settings(tx, tenantId);
      const refs = await this.resolveRefs(tx, auth, input.projectId ?? null, input.taskId ?? null);
      const now = new Date();
      const week = weekStartOf(zonedIsoDate(now, tz));
      await this.access.lockWeek(tx, tenantId, me, week);
      await this.assertWeekOpen(tx, tenantId, me, week);
      const stopped = await this.stopRunning(tx, tenantId, me, now);
      const entry = await tx.timeEntry.create({
        data: {
          tenantId,
          membershipId: me,
          projectId: refs.projectId,
          taskId: refs.taskId,
          description: input.description ?? null,
          startedAt: now,
          isBillable: input.isBillable ?? refs.defaultBillable,
        },
      });
      return {
        running: await this.dto(tx, auth, tz, entry.id),
        stopped: stopped ? await this.dto(tx, auth, tz, stopped.id) : null,
        warning: stopped?.capped ? CAPPED_WARNING : null,
        serverTime: now.toISOString(),
      };
    });
  }

  stop(): Promise<TimerStateDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      await this.access.lockTimer(tx, tenantId, me);
      const { tz } = await this.access.settings(tx, tenantId);
      const now = new Date();
      const stopped = await this.stopRunning(tx, tenantId, me, now);
      if (!stopped) throw conflict('No timer is running', 'NO_RUNNING_TIMER');
      return {
        running: null,
        stopped: await this.dto(tx, auth, tz, stopped.id),
        warning: stopped.capped ? CAPPED_WARNING : null,
        serverTime: now.toISOString(),
      };
    });
  }

  /** Stops every running timer of the member (normally at most one); returns the latest. */
  private async stopRunning(
    tx: Tx,
    tenantId: string,
    membershipId: string,
    now: Date,
  ): Promise<{ id: string; capped: boolean } | null> {
    const running = await tx.timeEntry.findMany({
      where: { tenantId, membershipId, endedAt: null },
      orderBy: { startedAt: 'desc' },
      select: { id: true, startedAt: true, taskId: true },
    });
    if (!running.length) return null;
    let latest: { id: string; capped: boolean } | null = null;
    for (const r of running) {
      const d = timerDuration(r.startedAt, now);
      await tx.timeEntry.update({
        where: { id: r.id },
        data: { endedAt: d.endedAt, durationMinutes: d.minutes },
      });
      latest ??= { id: r.id, capped: d.capped };
    }
    await this.recomputeTaskHours(
      tx,
      tenantId,
      running.map((r) => r.taskId),
    );
    return latest;
  }

  // ─────────────────────────── Shared internals ───────────────────────────

  /** Task.actualHours = Σ completed entry minutes / 60 (2 dp); null once no time is logged. Same transaction. */
  async recomputeTaskHours(tx: Tx, tenantId: string, taskIds: (string | null | undefined)[]) {
    for (const id of new Set(taskIds.filter((t): t is string => !!t))) {
      const agg = await tx.timeEntry.aggregate({
        where: { tenantId, taskId: id, endedAt: { not: null } },
        _sum: { durationMinutes: true },
        _count: { _all: true },
      });
      const actualHours = agg._count._all
        ? new Prisma.Decimal(agg._sum.durationMinutes ?? 0).div(60).toDecimalPlaces(2)
        : null;
      await tx.task.updateMany({ where: { id, tenantId }, data: { actualHours } });
    }
  }

  /** Context for mapping entries: lock state of every week involved. */
  async entryContext(
    tx: Tx,
    auth: AuthContext,
    tz: string,
    rows: { membershipId: string; startedAt: Date }[],
  ): Promise<EntryContext> {
    const weekStatus = new Map<string, TimesheetStatus>();
    if (rows.length) {
      const memberIds = [...new Set(rows.map((r) => r.membershipId))];
      const weeks = [...new Set(rows.map((r) => weekStartOf(zonedIsoDate(r.startedAt, tz))))];
      const sheets = await tx.timesheet.findMany({
        where: {
          tenantId: auth.tenantId!,
          membershipId: { in: memberIds },
          weekStart: { in: weeks.map(dateValue) },
        },
        select: { membershipId: true, weekStart: true, status: true },
      });
      for (const s of sheets) weekStatus.set(weekKey(s.membershipId, dateOnly(s.weekStart)!), s.status);
    }
    return {
      tz,
      me: auth.membershipId!,
      canTrack: auth.permissions.has('time.track'),
      canEditOthers: auth.permissions.has('time.view_all') && auth.permissions.has('time.approve'),
      weekStatus,
    };
  }

  async assertWeekOpen(tx: Tx, tenantId: string, membershipId: string, weekStart: string) {
    const sheet = await tx.timesheet.findUnique({
      where: { tenantId_membershipId_weekStart: { tenantId, membershipId, weekStart: dateValue(weekStart) } },
      select: { status: true },
    });
    if (sheet && isLocked(sheet.status)) {
      throw conflict(
        `The timesheet for the week of ${weekStart} is ${sheet.status === 'APPROVED' ? 'approved' : 'submitted'} — it must be reopened before its time can change`,
        'TIMESHEET_LOCKED',
      );
    }
  }

  private async dto(tx: Tx, auth: AuthContext, tz: string, id: string): Promise<TimeEntryDto> {
    const row = await tx.timeEntry.findFirst({
      where: { id, tenantId: auth.tenantId! },
      include: entryInclude,
    });
    if (!row) throw notFound('Time entry');
    return toEntryDto(row, await this.entryContext(tx, auth, tz, [row]));
  }

  /** Own entries (time.track), or anyone's with time.view_all + time.approve. Others' entries are invisible without view_all. */
  private async editableEntry(tx: Tx, auth: AuthContext, id: string): Promise<EntryRow> {
    const entry = await tx.timeEntry.findFirst({
      where: { id, tenantId: auth.tenantId! },
      include: entryInclude,
    });
    if (!entry) throw notFound('Time entry');
    if (entry.membershipId === auth.membershipId) {
      if (!auth.permissions.has('time.track')) throw forbidden('Your role cannot change time entries');
      return entry;
    }
    if (!auth.permissions.has('time.view_all')) throw notFound('Time entry');
    if (!auth.permissions.has('time.approve'))
      throw forbidden('Changing other people’s time requires the “view all” and “approve” time permissions');
    return entry;
  }

  /** Validates project/task against the tenant and the caller's delivery visibility. A task implies its project. */
  private async resolveRefs(
    tx: Tx,
    auth: AuthContext,
    projectId: string | null,
    taskId: string | null,
  ): Promise<ResolvedRefs> {
    let project: { id: string; billingType: string } | null = null;
    if (taskId) {
      const task = await tx.task.findFirst({
        where: { AND: [{ id: taskId }, this.delivery.taskWhere(auth)] },
        select: { projectId: true, project: { select: { id: true, billingType: true } } },
      });
      if (!task) throw notFound('Task');
      if (projectId && projectId !== task.projectId)
        throw badRequest('The task belongs to a different project', 'INVALID_REFERENCE');
      project = task.project;
    } else if (projectId) {
      project = await tx.project.findFirst({
        where: { AND: [{ id: projectId }, this.delivery.projectWhere(auth)] },
        select: { id: true, billingType: true },
      });
      if (!project) throw notFound('Project');
    }
    return {
      projectId: project?.id ?? null,
      taskId,
      defaultBillable: project ? project.billingType !== 'NON_BILLABLE' : true,
    };
  }

  private assertTiming(t: EntryTiming, tz: string) {
    if (t.durationMinutes < 1)
      throw badRequest('End time must be after the start time', 'INVALID_TIME_RANGE');
    if (t.durationMinutes > MAX_ENTRY_MINUTES)
      throw badRequest('A single entry cannot exceed 24 hours', 'INVALID_DURATION');
    if (t.date < EARLIEST_DATE) throw badRequest('That date is too far in the past', 'INVALID_DATE');
    const latest = isoDateAddDays(zonedIsoDate(new Date(), tz), 1);
    if (t.date > latest) throw badRequest('Time can’t be logged for future dates', 'FUTURE_DATE');
  }

  private async assertDailyLimit(
    tx: Tx,
    tenantId: string,
    membershipId: string,
    t: EntryTiming,
    tz: string,
    excludeId: string | null,
  ) {
    const agg = await tx.timeEntry.aggregate({
      where: {
        tenantId,
        membershipId,
        endedAt: { not: null },
        startedAt: { gte: zonedDayStart(t.date, tz), lt: zonedDayStart(isoDateAddDays(t.date, 1), tz) },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      _sum: { durationMinutes: true },
    });
    const total = (agg._sum.durationMinutes ?? 0) + t.durationMinutes;
    if (total > MAX_ENTRY_MINUTES) {
      throw badRequest(
        `That would bring ${t.date} to ${formatDuration(total)} — a day can’t have more than 24 hours of time`,
        'DAILY_LIMIT',
      );
    }
  }
}
