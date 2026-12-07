import type { Prisma } from '@prisma/client';
import {
  LOCKED_TIMESHEET_STATUSES,
  isoDateAddDays,
  weekStartOf,
  type MemberRef,
  type ProjectRef,
  type TimeEntryDto,
  type TimesheetStatus,
  type TimesheetSummaryDto,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { dateOnly } from '../../common/serialize';
import { describeTiming } from './time.utils';

export const entryInclude = {
  membership: { include: memberInclude },
  project: { select: { id: true, code: true, name: true } },
  task: { select: { id: true, number: true, title: true, project: { select: { code: true } } } },
} satisfies Prisma.TimeEntryInclude;
export type EntryRow = Prisma.TimeEntryGetPayload<{ include: typeof entryInclude }>;

export const weekKey = (membershipId: string, weekStart: string) => `${membershipId}:${weekStart}`;

export interface EntryContext {
  tz: string;
  me: string;
  /** time.track — may change own entries. */
  canTrack: boolean;
  /** time.view_all + time.approve — may change other people's entries. */
  canEditOthers: boolean;
  /** Timesheet status per `weekKey(membershipId, weekStart)`. */
  weekStatus: Map<string, TimesheetStatus>;
}

export function isLocked(status: TimesheetStatus | null | undefined): boolean {
  return !!status && LOCKED_TIMESHEET_STATUSES.includes(status);
}

export function toEntryDto(e: EntryRow, ctx: EntryContext): TimeEntryDto {
  const timing = describeTiming(e.startedAt, e.endedAt, ctx.tz);
  const weekStart = weekStartOf(timing.date);
  const status = ctx.weekStatus.get(weekKey(e.membershipId, weekStart)) ?? null;
  const locked = isLocked(status);
  return {
    id: e.id,
    member: toMemberRef(e.membership),
    project: e.project,
    task: e.task
      ? { id: e.task.id, key: `${e.task.project.code}-${e.task.number}`, title: e.task.title }
      : null,
    description: e.description,
    date: timing.date,
    weekStart,
    startedAt: e.startedAt.toISOString(),
    endedAt: e.endedAt?.toISOString() ?? null,
    startTime: timing.startTime,
    endTime: timing.endTime,
    durationMinutes: e.durationMinutes,
    isBillable: e.isBillable,
    isRunning: e.endedAt === null,
    timesheetStatus: status,
    locked,
    canEdit: !locked && (e.membershipId === ctx.me ? ctx.canTrack : ctx.canEditOthers),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export const timesheetInclude = {
  membership: { include: memberInclude },
  _count: { select: { entries: true } },
} satisfies Prisma.TimesheetInclude;
export type TimesheetRow = Prisma.TimesheetGetPayload<{ include: typeof timesheetInclude }>;

export function toTimesheetSummary(
  t: TimesheetRow,
  decidedBy: MemberRef | null,
  projects: ProjectRef[],
): TimesheetSummaryDto {
  const weekStart = dateOnly(t.weekStart)!;
  return {
    id: t.id,
    member: toMemberRef(t.membership)!,
    weekStart,
    weekEnd: isoDateAddDays(weekStart, 6),
    status: t.status,
    totalMinutes: t.totalMinutes,
    billableMinutes: t.billableMinutes,
    entryCount: t._count.entries,
    projects,
    submittedAt: t.submittedAt?.toISOString() ?? null,
    decidedAt: t.decidedAt?.toISOString() ?? null,
    decidedBy,
    rejectionReason: t.rejectionReason,
  };
}

/** "2026-12-07" → "7 Dec 2026" (for notification and audit text). */
export function weekLabel(weekStart: string): string {
  return new Date(`${weekStart}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
