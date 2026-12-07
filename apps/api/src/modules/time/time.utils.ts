import { Prisma } from '@prisma/client';
import {
  isZonedMidnight,
  isValidTimeZone,
  zonedClock,
  zonedDayStart,
  zonedIsoDate,
  zonedTimeToUtc,
  type TimeReportDayDto,
} from '@splec/shared';

// Pure helpers for the time module (no database access) — unit tested in time.utils.spec.ts.

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const MINUTE_MS = 60_000;
const ZERO = new Prisma.Decimal(0);

export const safeTimeZone = (tz: string | null | undefined) => (isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE);

/** 'YYYY-MM-DD' → Date at UTC midnight (the value Prisma uses for @db.Date columns). */
export const dateValue = (d: string) => new Date(`${d}T00:00:00.000Z`);

export interface EntryTiming {
  date: string;
  startedAt: Date;
  endedAt: Date;
  durationMinutes: number;
}

export interface TimingInput {
  date?: string;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
}

/**
 * Clock view of an entry in the company timezone. Duration-only entries are stored starting at local
 * midnight and have no clock times.
 */
export function describeTiming(startedAt: Date, endedAt: Date | null, tz: string) {
  const ranged = !isZonedMidnight(startedAt, tz);
  return {
    date: zonedIsoDate(startedAt, tz),
    startTime: ranged ? zonedClock(startedAt, tz) : null,
    endTime: ranged && endedAt ? zonedClock(endedAt, tz) : null,
  };
}

/**
 * Resolves the stored timing of a manual entry from user input (clock times are company-timezone wall
 * times). For partial updates pass the `current` entry; returns null when the timing does not change.
 * Sending only `date` moves the entry to that day keeping its start clock time and duration.
 */
export function resolveTiming(
  input: TimingInput,
  tz: string,
  current?: { startedAt: Date; durationMinutes: number },
): EntryTiming | null {
  const ranged = input.startTime !== undefined && input.endTime !== undefined;
  const byDuration = input.durationMinutes !== undefined;
  if (!ranged && !byDuration && input.date === undefined) return null;
  if (!input.date && !current) throw new Error('resolveTiming: date is required for new entries');
  const date = input.date ?? zonedIsoDate(current!.startedAt, tz);
  if (ranged) {
    const startedAt = zonedTimeToUtc(date, input.startTime!, tz);
    const endedAt = zonedTimeToUtc(date, input.endTime!, tz);
    return {
      date,
      startedAt,
      endedAt,
      durationMinutes: Math.round((endedAt.getTime() - startedAt.getTime()) / MINUTE_MS),
    };
  }
  const durationMinutes = byDuration ? input.durationMinutes! : current!.durationMinutes;
  const startedAt =
    byDuration || isZonedMidnight(current!.startedAt, tz)
      ? zonedDayStart(date, tz)
      : zonedTimeToUtc(date, zonedClock(current!.startedAt, tz), tz);
  return {
    date,
    startedAt,
    endedAt: new Date(startedAt.getTime() + durationMinutes * MINUTE_MS),
    durationMinutes,
  };
}

// ─────────────────────────── Reports ───────────────────────────

/** One row of the SQL aggregation: minutes per member × project × task × billable × day. */
export interface ReportGroup {
  membershipId: string;
  projectId: string | null;
  taskId: string | null;
  isBillable: boolean;
  day: string;
  minutes: number;
}

export interface MemberRates {
  billable: Prisma.Decimal | null;
  cost: Prisma.Decimal | null;
}

export interface ReportBucket {
  minutes: number;
  billableMinutes: number;
  billableAmount: Prisma.Decimal;
  cost: Prisma.Decimal;
}

const emptyBucket = (): ReportBucket => ({
  minutes: 0,
  billableMinutes: 0,
  billableAmount: ZERO,
  cost: ZERO,
});

function bucket(map: Map<string, ReportBucket>, key: string): ReportBucket {
  let b = map.get(key);
  if (!b) map.set(key, (b = emptyBucket()));
  return b;
}

/**
 * Aggregates report groups by `keyOf` (project, task, client or member), per member and per day.
 * Billable amount = billable minutes × the member's billable rate / 60; cost = all minutes × cost rate / 60.
 * Members without a rate contribute 0 and are reported in `missingBillableRate` / `missingCostRate`.
 */
export function aggregateReport(
  groups: ReportGroup[],
  keyOf: (g: ReportGroup) => string,
  rates: Map<string, MemberRates>,
  days: string[],
) {
  const rows = new Map<string, ReportBucket>();
  const members = new Map<string, ReportBucket>();
  const totals = emptyBucket();
  const daily = new Map<string, TimeReportDayDto>(
    days.map((d) => [d, { date: d, minutes: 0, billableMinutes: 0 }]),
  );
  const missingBillableRate = new Set<string>();
  const missingCostRate = new Set<string>();

  for (const g of groups) {
    if (!g.minutes) continue;
    const rate = rates.get(g.membershipId);
    const billableAmount =
      g.isBillable && rate?.billable ? new Prisma.Decimal(g.minutes).mul(rate.billable).div(60) : ZERO;
    const cost = rate?.cost ? new Prisma.Decimal(g.minutes).mul(rate.cost).div(60) : ZERO;
    if (g.isBillable && !rate?.billable) missingBillableRate.add(g.membershipId);
    if (!rate?.cost) missingCostRate.add(g.membershipId);
    for (const b of [bucket(rows, keyOf(g)), bucket(members, g.membershipId), totals]) {
      b.minutes += g.minutes;
      if (g.isBillable) b.billableMinutes += g.minutes;
      b.billableAmount = b.billableAmount.add(billableAmount);
      b.cost = b.cost.add(cost);
    }
    const day = daily.get(g.day);
    if (day) {
      day.minutes += g.minutes;
      if (g.isBillable) day.billableMinutes += g.minutes;
    }
  }
  return { rows, members, totals, daily: [...daily.values()], missingBillableRate, missingCostRate };
}

/**
 * Logged time against capacity: weekly capacity is prorated over the Monday–Friday days in the period.
 * Context for planning only — never a productivity score.
 */
export function utilization(
  minutes: number,
  billableMinutes: number,
  weeklyCapacityHours: number | null,
  weekdays: number,
) {
  const capacityMinutes =
    weeklyCapacityHours === null ? null : Math.round((weeklyCapacityHours * 60 * weekdays) / 5);
  return {
    capacityMinutes,
    utilizationPercent: capacityMinutes ? Math.round((minutes / capacityMinutes) * 100) : null,
    billablePercent: minutes ? Math.round((billableMinutes / minutes) * 100) : null,
  };
}
