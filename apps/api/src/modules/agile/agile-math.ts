import type { BurndownDayDto } from '@splec/shared';

/**
 * Pure date-bucketing and sprint math for the agile module (no I/O — unit tested in agile-math.spec.ts).
 * Calendar days are 'YYYY-MM-DD' strings in the company's timezone.
 */

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
/** Upper bound for a burndown series (≈ 2 years) — guards against runaway date ranges. */
export const MAX_BURNDOWN_DAYS = 731;

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Calendar day (YYYY-MM-DD) of an instant in an IANA timezone. */
export function dayInZone(at: Date, timeZone: string): string {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(timeZone, f);
  }
  const parts = f.formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

const toUtc = (day: string) => Date.parse(`${day}T00:00:00.000Z`);

export function addDays(day: string, days: number): string {
  return new Date(toUtc(day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

export const minDay = (a: string, b: string) => (a <= b ? a : b);
export const maxDay = (a: string, b: string) => (a >= b ? a : b);

const round2 = (n: number) => Math.round(n * 100) / 100;

export const points = (storyPoints: number | null | undefined) => storyPoints ?? 0;

/** When a task counts as completed: DONE tasks use `completedAt` (falling back to `updatedAt` for imported data). */
export function completionTime(t: {
  status: string;
  completedAt: Date | null;
  updatedAt: Date;
}): Date | null {
  if (t.status !== 'DONE') return null;
  return t.completedAt ?? t.updatedAt;
}

/** Default name for a new sprint: one more than the highest "Sprint N" (or the sprint count). */
export function nextSprintName(existing: string[]): string {
  let max = existing.length;
  for (const name of existing) {
    const m = /^sprint\s+(\d{1,6})$/i.exec(name.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Sprint ${max + 1}`;
}

/** Mean rounded to one decimal; null for an empty list. */
export function average(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10;
}

export interface BurndownTask {
  points: number;
  /** When the task was completed (null = still open / not completed within the sprint). */
  completedAt: Date | null;
}

export interface BurndownInput {
  /** First day of the series (sprint start). */
  startDate: string;
  /** Planned last day; null = open-ended (the series runs to `today` / the close day). */
  endDate: string | null;
  /** Today in the company timezone. */
  today: string;
  /** Completed sprints: when the sprint closed. Later completions don't count and actuals stop that day. */
  closedAt: Date | null;
  /** Ideal line starts here; falls back to the scope when null. */
  committedPoints: number | null;
  timeZone: string;
  tasks: BurndownTask[];
  maxDays?: number;
}

export interface BurndownSeries {
  scopePoints: number;
  completedPoints: number;
  remainingPoints: number;
  days: BurndownDayDto[];
}

/**
 * Daily burndown/burnup series. Each day's values are as of the end of that day:
 * - scope = points of every task in the sprint (constant — derived from current membership),
 * - completed = points of tasks completed on or before the day (completions before the start count on day one),
 * - remaining = scope − completed,
 * - ideal = straight line from the committed points on the start day to 0 on the planned end day (0 after it).
 * Days after today (or after the close day of a completed sprint) only carry the ideal value.
 */
export function computeBurndown(input: BurndownInput): BurndownSeries {
  const maxDays = input.maxDays ?? MAX_BURNDOWN_DAYS;
  const scope = input.tasks.reduce((s, t) => s + t.points, 0);
  const closedDay = input.closedAt ? dayInZone(input.closedAt, input.timeZone) : null;
  const lastActual = closedDay ?? input.today;

  const completions = input.tasks
    .filter((t) => t.completedAt && (!input.closedAt || t.completedAt.getTime() <= input.closedAt.getTime()))
    .map((t) => ({ day: dayInZone(t.completedAt!, input.timeZone), points: t.points }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const completedTotal = completions.reduce((s, c) => s + c.points, 0);

  const lastDay = maxDay(input.startDate, maxDay(input.endDate ?? lastActual, lastActual));
  const length = Math.min(daysBetween(input.startDate, lastDay) + 1, maxDays);
  const idealEnd = input.endDate ?? lastDay;
  const span = Math.max(1, daysBetween(input.startDate, idealEnd));
  const idealStart = input.committedPoints ?? scope;

  const days: BurndownDayDto[] = [];
  let cursor = 0;
  let completed = 0;
  for (let i = 0; i < length; i++) {
    const date = addDays(input.startDate, i);
    const idealPoints = round2(Math.max(0, idealStart * (1 - i / span)));
    if (date > lastActual) {
      days.push({ date, idealPoints, remainingPoints: null, completedPoints: null, scopePoints: null });
      continue;
    }
    while (cursor < completions.length && completions[cursor]!.day <= date)
      completed += completions[cursor++]!.points;
    days.push({
      date,
      idealPoints,
      remainingPoints: scope - completed,
      completedPoints: completed,
      scopePoints: scope,
    });
  }
  return {
    scopePoints: scope,
    completedPoints: completedTotal,
    remainingPoints: scope - completedTotal,
    days,
  };
}
