import { z } from 'zod';
import type { MemberRef } from '../types';
import { listQuerySchema, optionalText } from './common';
import type { ProjectRef } from './projects';

// Zod schemas, DTOs and pure helpers for Time Tracking (timers, manual entries, weekly timesheets
// with approvals, reports). Shared by API validation and web forms.
//
// Days and weeks are always evaluated in the COMPANY timezone (CompanyProfile.timezone); weeks start
// on Monday. Durations are whole minutes. Time tracking is opt-in self-reporting: no screenshots,
// activity or keystroke monitoring.

// ─────────────────────────── Constants ───────────────────────────

export const TIMESHEET_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];
/** A week whose timesheet is in one of these states is locked: its entries cannot change. */
export const LOCKED_TIMESHEET_STATUSES: readonly TimesheetStatus[] = ['SUBMITTED', 'APPROVED'];

export const TIME_REPORT_GROUPS = ['project', 'member', 'task', 'client'] as const;
export type TimeReportGroupBy = (typeof TIME_REPORT_GROUPS)[number];

/** Longest single entry, and the most time that can be logged on one day. */
export const MAX_ENTRY_MINUTES = 24 * 60;
/** Running timers longer than this are capped when stopped (forgotten timers). */
export const TIMER_CAP_MINUTES = 16 * 60;
/** Longest period a report can cover. */
export const MAX_REPORT_DAYS = 366;

export const TIME_ENTRY_SORT_FIELDS = ['startedAt', 'durationMinutes', 'createdAt'] as const;

export const UTILIZATION_NOTE =
  'Utilization compares logged hours with each person’s configured weekly capacity. It is context for planning and balancing workload — not a measure of productivity or performance.';

// ─────────────────────────── Schemas ───────────────────────────

const isoDate = z.iso.date();
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeOfDay = z.string().trim().regex(TIME_OF_DAY, 'Use 24-hour time, e.g. 09:30');
const nullableId = z.uuid().nullable().optional();
const meOrId = z.union([z.literal('me'), z.uuid()]);
const durationMinutes = z.coerce
  .number()
  .int('Use whole minutes')
  .min(1, 'Log at least 1 minute')
  .max(MAX_ENTRY_MINUTES, 'A single entry cannot exceed 24 hours');

interface TimeSpec {
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
}

/** Either `startTime` + `endTime` (same day) or `durationMinutes` — never both. */
function checkTimeSpec(v: TimeSpec, ctx: z.RefinementCtx, required: boolean) {
  const ranged = v.startTime !== undefined || v.endTime !== undefined;
  if (ranged) {
    if (v.startTime === undefined)
      ctx.addIssue({ code: 'custom', path: ['startTime'], message: 'Start time is required' });
    if (v.endTime === undefined)
      ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time is required' });
    if (v.durationMinutes !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['durationMinutes'],
        message: 'Give either start and end times or a duration, not both',
      });
    }
    if (v.startTime && v.endTime && v.endTime <= v.startTime) {
      ctx.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'End time must be after the start time (split entries that cross midnight)',
      });
    }
  } else if (required && v.durationMinutes === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['durationMinutes'],
      message: 'Enter a duration or start and end times',
    });
  }
}

const entryFields = {
  /** Day of the work (YYYY-MM-DD, company timezone). */
  date: isoDate,
  /** Optional clock times (HH:mm, company timezone). */
  startTime: timeOfDay.optional(),
  endTime: timeOfDay.optional(),
  durationMinutes: durationMinutes.optional(),
  description: optionalText(1000),
  projectId: nullableId,
  /** A task implies its project. */
  taskId: nullableId,
  /** Defaults to true, or false when the project is NON_BILLABLE. */
  isBillable: z.boolean().optional(),
};

export const createTimeEntrySchema = z
  .object(entryFields)
  .superRefine((v, ctx) => checkTimeSpec(v, ctx, true));
export type CreateTimeEntryInput = z.infer<typeof createTimeEntrySchema>;

/**
 * Partial update. Sending `date` alone moves the entry to that day (keeping its clock times);
 * sending times or a duration replaces the entry's timing. Running timers only accept
 * description, project, task and billable changes.
 */
export const updateTimeEntrySchema = z
  .object(entryFields)
  .partial()
  .superRefine((v, ctx) => checkTimeSpec(v, ctx, false));
export type UpdateTimeEntryInput = z.infer<typeof updateTimeEntrySchema>;

export const timeEntryListQuerySchema = listQuerySchema
  .extend({
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
    /** `me` (default) or a membership id — other people's entries need time.view_all. */
    memberId: meOrId.optional(),
    /** Everyone's entries (time.view_all). */
    all: z.stringbool().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    /** Project id, or `none` for entries without a project. */
    projectId: z.union([z.literal('none'), z.uuid()]).optional(),
    taskId: z.uuid().optional(),
    billable: z.stringbool().optional(),
    running: z.stringbool().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: '`from` must be on or before `to`',
    path: ['from'],
  });
export type TimeEntryListQuery = z.infer<typeof timeEntryListQuerySchema>;

export const startTimerSchema = z.object({
  projectId: nullableId,
  taskId: nullableId,
  description: optionalText(1000),
  isBillable: z.boolean().optional(),
});
export type StartTimerInput = z.infer<typeof startTimerSchema>;

export const timesheetQuerySchema = z.object({ memberId: meOrId.optional() });
export type TimesheetQuery = z.infer<typeof timesheetQuerySchema>;

export const rejectTimesheetSchema = z.object({
  reason: z.string().trim().min(3, 'Tell the person what needs to change (at least 3 characters)').max(1000),
});
export type RejectTimesheetInput = z.infer<typeof rejectTimesheetSchema>;

/** `GET /time/approvals` — pending (SUBMITTED, default) or recently decided timesheets the caller may decide. */
export const timesheetApprovalsQuerySchema = z.object({
  status: z.enum(TIMESHEET_STATUSES).default('SUBMITTED'),
});
export type TimesheetApprovalsQuery = z.infer<typeof timesheetApprovalsQuerySchema>;

export const timeReportQuerySchema = z
  .object({
    /** Defaults to the first day of the current month (company timezone). */
    from: isoDate.optional(),
    /** Defaults to today (company timezone). */
    to: isoDate.optional(),
    groupBy: z.enum(TIME_REPORT_GROUPS).default('project'),
    projectId: z.uuid().optional(),
    /** `me` or a membership id (other people need time.view_all). */
    memberId: meOrId.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: '`from` must be on or before `to`',
    path: ['from'],
  });
export type TimeReportQuery = z.infer<typeof timeReportQuerySchema>;

// ─────────────────────────── Web forms ───────────────────────────

export const TIME_ENTRY_MODES = ['duration', 'range'] as const;
export type TimeEntryMode = (typeof TIME_ENTRY_MODES)[number];

/**
 * "Log time" form (manual entry dialog, task panel quick log). Accepts human durations such as
 * `1h 30m`, `1.5` or `1:30` and outputs a `CreateTimeEntryInput`.
 */
export const timeEntryFormSchema = z
  .object({
    mode: z.enum(TIME_ENTRY_MODES),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'),
    duration: z.string().trim().max(30),
    startTime: z.string().trim(),
    endTime: z.string().trim(),
    description: z.string().trim().max(1000, 'Keep the description under 1000 characters'),
    projectId: z.string(),
    taskId: z.string(),
    isBillable: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'duration') {
      const minutes = parseDurationInput(v.duration);
      if (minutes === null)
        ctx.addIssue({
          code: 'custom',
          path: ['duration'],
          message: 'Enter a duration like 1h 30m, 1.5 or 1:30',
        });
      else if (minutes > MAX_ENTRY_MINUTES) {
        const bare = /^\d+$/.test(v.duration);
        ctx.addIssue({
          code: 'custom',
          path: ['duration'],
          message: bare
            ? `A bare number means hours — did you mean ${v.duration}m?`
            : 'A single entry cannot exceed 24 hours',
        });
      }
      return;
    }
    if (!TIME_OF_DAY.test(v.startTime))
      ctx.addIssue({ code: 'custom', path: ['startTime'], message: 'Enter a start time' });
    if (!TIME_OF_DAY.test(v.endTime))
      ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'Enter an end time' });
    else if (TIME_OF_DAY.test(v.startTime) && v.endTime <= v.startTime) {
      ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time must be after the start time' });
    }
  })
  .transform((v): CreateTimeEntryInput => ({
    date: v.date,
    ...(v.mode === 'duration'
      ? { durationMinutes: parseDurationInput(v.duration)! }
      : { startTime: v.startTime, endTime: v.endTime }),
    description: v.description || null,
    projectId: v.projectId || null,
    taskId: v.taskId || null,
    isBillable: v.isBillable,
  }));
export type TimeEntryFormValues = z.input<typeof timeEntryFormSchema>;

// ─────────────────────────── DTOs ───────────────────────────

export interface TimeEntryTaskRef {
  id: string;
  /** Human key, e.g. `WEB-42`. */
  key: string;
  title: string;
}

export interface TimeEntryDto {
  id: string;
  member: MemberRef | null;
  project: ProjectRef | null;
  task: TimeEntryTaskRef | null;
  description: string | null;
  /** Day the entry belongs to (YYYY-MM-DD, company timezone). */
  date: string;
  /** Monday of the entry's week (company timezone). */
  weekStart: string;
  startedAt: string;
  /** Null while the timer is running. */
  endedAt: string | null;
  /** Clock times (HH:mm, company timezone); null for duration-only entries. */
  startTime: string | null;
  endTime: string | null;
  /** Null while the timer is running. */
  durationMinutes: number | null;
  isBillable: boolean;
  isRunning: boolean;
  /** Status of the week's timesheet once it has been submitted at least once. */
  timesheetStatus: TimesheetStatus | null;
  /** The week is submitted or approved — the entry cannot change. */
  locked: boolean;
  /** Whether the current user may edit or delete the entry. */
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `GET /time/timer` and the result of starting/stopping a timer. */
export interface TimerStateDto {
  /** The member's running timer (null when none). */
  running: TimeEntryDto | null;
  /** The entry this request stopped (start stops any running timer first). */
  stopped: TimeEntryDto | null;
  /** E.g. a forgotten timer that was capped at 16 hours. */
  warning: string | null;
  /** Server clock, to correct client clock skew for the live elapsed counter. */
  serverTime: string;
}

export interface TimesheetDayDto {
  date: string;
  minutes: number;
  billableMinutes: number;
}

export interface TimesheetRowDto {
  /** Null = time not linked to a project. */
  project: ProjectRef | null;
  /** Minutes per day, Monday → Sunday. */
  minutes: number[];
  totalMinutes: number;
  billableMinutes: number;
}

export interface TimesheetDto {
  /** Null until the week is submitted for the first time. */
  id: string | null;
  member: MemberRef;
  weekStart: string;
  weekEnd: string;
  timezone: string;
  status: TimesheetStatus;
  days: TimesheetDayDto[];
  rows: TimesheetRowDto[];
  totalMinutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  /** Weekly capacity from the employee profile (context only). */
  capacityMinutes: number | null;
  entryCount: number;
  hasRunningTimer: boolean;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedBy: MemberRef | null;
  rejectionReason: string | null;
  isMine: boolean;
  locked: boolean;
  canSubmit: boolean;
  /** Why the week cannot be submitted right now (null when it can, or when it is not yours). */
  submitBlockedReason: string | null;
  /** Approve or reject. */
  canDecide: boolean;
  canReopen: boolean;
  entries: TimeEntryDto[];
}

export interface TimesheetSummaryDto {
  id: string;
  member: MemberRef;
  weekStart: string;
  weekEnd: string;
  status: TimesheetStatus;
  totalMinutes: number;
  billableMinutes: number;
  entryCount: number;
  projects: ProjectRef[];
  submittedAt: string | null;
  decidedAt: string | null;
  decidedBy: MemberRef | null;
  rejectionReason: string | null;
}

export interface TimeReportRowDto {
  /** Group id, or `none` for time without a project / task / client. */
  key: string;
  label: string;
  /** Secondary text (project of a task, client of a project, email of a member). */
  sublabel: string | null;
  minutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  /** Σ billable hours × the person's billable rate (null when amounts are hidden). */
  billableAmount: string | null;
  /** Σ hours × the person's cost rate (null when amounts are hidden). */
  cost: string | null;
  /** Task estimate (tasks) or Σ task estimates (projects, clients); all time. */
  estimateHours: string | null;
  /** Recorded actual hours of the task(s); all time. */
  actualHours: string | null;
}

export interface TimeReportDayDto {
  date: string;
  minutes: number;
  billableMinutes: number;
}

export interface TimeUtilizationDto {
  member: MemberRef;
  minutes: number;
  billableMinutes: number;
  /** Weekly capacity prorated over the weekdays in the period. */
  capacityMinutes: number | null;
  utilizationPercent: number | null;
  /** Share of logged time that was billable. */
  billablePercent: number | null;
}

export interface TimeReportTotalsDto {
  minutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  billableAmount: string | null;
  cost: string | null;
}

export interface TimeReportDto {
  from: string;
  to: string;
  timezone: string;
  currency: string;
  groupBy: TimeReportGroupBy;
  /** `own` = only the caller's time (no time.view_all, or filtered to themselves). */
  scope: 'all' | 'own';
  /** Billable amounts and costs need rate visibility (finance/people admins, or your own time). */
  amountsVisible: boolean;
  rows: TimeReportRowDto[];
  totals: TimeReportTotalsDto;
  daily: TimeReportDayDto[];
  /** Only with time.view_all. */
  utilization: TimeUtilizationDto[] | null;
  utilizationNote: string | null;
  warnings: string[];
}

// ─────────────────────────── Pure helpers (API + web) ───────────────────────────

const pad2 = (n: number) => String(n).padStart(2, '0');
const MINUTE_MS = 60_000;

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const zonedFormatters = new Map<string, Intl.DateTimeFormat>();
function zonedParts(instant: Date, timeZone: string) {
  let f = zonedFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zonedFormatters.set(timeZone, f);
  }
  const out = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of f.formatToParts(instant)) {
    if (p.type in out) out[p.type as keyof typeof out] = Number(p.value);
  }
  out.hour %= 24;
  return out;
}

/** Calendar date (YYYY-MM-DD) of an instant in a timezone. */
export function zonedIsoDate(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Wall-clock time (HH:mm) of an instant in a timezone. */
export function zonedClock(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** True when the instant is exactly midnight (00:00:00.000) in the timezone. */
export function isZonedMidnight(instant: Date, timeZone: string): boolean {
  const p = zonedParts(instant, timeZone);
  return p.hour === 0 && p.minute === 0 && p.second === 0 && instant.getUTCMilliseconds() === 0;
}

/** Offset of the timezone from UTC at that instant, in minutes (e.g. +330 for Asia/Kolkata). */
export function timeZoneOffsetMinutes(instant: Date, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((wall - Math.floor(instant.getTime() / 1000) * 1000) / MINUTE_MS);
}

/**
 * UTC instant of a wall-clock time (`HH:mm`) on a date in a timezone. DST-safe: ambiguous times
 * resolve to the first occurrence; times inside a DST gap resolve to a valid neighbouring instant.
 */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const first = timeZoneOffsetMinutes(new Date(wall), timeZone);
  const candidate = wall - first * MINUTE_MS;
  const second = timeZoneOffsetMinutes(new Date(candidate), timeZone);
  return new Date(second === first ? candidate : wall - second * MINUTE_MS);
}

/** UTC instant at which the given calendar day starts in the timezone. */
export function zonedDayStart(date: string, timeZone: string): Date {
  return zonedTimeToUtc(date, '00:00', timeZone);
}

export function isoDateAddDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (YYYY-MM-DD). */
export function isoDateDiffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Monday of the week containing `date` (YYYY-MM-DD). */
export function weekStartOf(date: string): string {
  return isoDateAddDays(date, 1 - isoWeekday(date));
}

/** Monday of the current week in the timezone. */
export function currentWeekStart(timeZone: string, now = new Date()): string {
  return weekStartOf(zonedIsoDate(now, timeZone));
}

/** The 7 dates (Mon → Sun) of the week starting `weekStart`. */
export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => isoDateAddDays(weekStart, i));
}

/** Number of Monday–Friday days in the inclusive range. */
export function countWeekdays(from: string, to: string): number {
  let n = 0;
  for (let d = from; d <= to; d = isoDateAddDays(d, 1)) if (isoWeekday(d) <= 5) n++;
  return n;
}

/** Elapsed milliseconds → whole minutes, rounded up, at least 1. */
export function roundUpToMinutes(ms: number): number {
  return Math.max(1, Math.ceil(Math.max(0, ms) / MINUTE_MS));
}

/** Duration of a stopped timer, capped for forgotten timers. */
export function timerDuration(
  startedAt: Date,
  stoppedAt: Date,
): { minutes: number; endedAt: Date; capped: boolean } {
  const minutes = roundUpToMinutes(stoppedAt.getTime() - startedAt.getTime());
  if (minutes <= TIMER_CAP_MINUTES)
    return { minutes, endedAt: new Date(Math.max(stoppedAt.getTime(), startedAt.getTime())), capped: false };
  return {
    minutes: TIMER_CAP_MINUTES,
    endedAt: new Date(startedAt.getTime() + TIMER_CAP_MINUTES * MINUTE_MS),
    capped: true,
  };
}

/**
 * Parses a human duration into minutes: `1h 30m`, `1h30`, `90m`, `45 min`, `1:30`, `1.5` / `1,5`
 * (a bare number means hours). Returns null when the input is empty, invalid or not positive.
 */
export function parseDurationInput(input: string | null | undefined): number | null {
  const s = (input ?? '').trim().toLowerCase().replace(/,/g, '.');
  if (!s) return null;
  let minutes: number | null = null;
  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(s);
  if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2]);
  else if (/^\d+(\.\d+)?$/.test(s) || /^\.\d+$/.test(s)) minutes = Number(s) * 60;
  else {
    const m =
      /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes)?)?$/.exec(
        s,
      );
    if (m && (m[1] !== undefined || m[2] !== undefined)) {
      const hasUnit = /[a-z]/.test(s);
      if (!hasUnit) return null;
      minutes = Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
    }
  }
  if (minutes === null || !Number.isFinite(minutes)) return null;
  const rounded = Math.round(minutes);
  return rounded > 0 ? rounded : null;
}

/** `90` → `1h 30m`, `45` → `45m`, `120` → `2h`, `0` → `0m`. */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—';
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Minutes → decimal hours rounded to 2 dp (e.g. 90 → 1.5). */
export function minutesToHours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/** Seconds → `hh:mm:ss` (hours keep growing past 24). */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
}
