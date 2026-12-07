import { Prisma } from '@prisma/client';
import type { MonthlyCountPoint, MonthlyFinancePoint, WeeklyTaskPoint } from '@splec/shared';

/** Pure date/money helpers used by the dashboard. Dates are 'YYYY-MM-DD' strings in the company's timezone. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

type DecimalLike = Prisma.Decimal | string | number | null | undefined;

const dec = (v: DecimalLike) => new Prisma.Decimal(v ?? 0);

/** Current calendar date (YYYY-MM-DD) in an IANA timezone. */
export function todayInTz(tz: string, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Offset (minutes east of UTC) of `tz` at the instant `at`. */
export function tzOffsetMinutes(tz: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(at);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
    return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
  } catch {
    return 0;
  }
}

/** UTC instant of local midnight at the start of `date` in `tz`. */
export function zonedStartOfDay(date: string, tz: string): Date {
  const guess = new Date(`${date}T00:00:00.000Z`);
  const offset = tzOffsetMinutes(tz, guess);
  const first = new Date(guess.getTime() - offset * 60_000);
  // Re-check around DST transitions.
  const offset2 = tzOffsetMinutes(tz, first);
  return offset2 === offset ? first : new Date(guess.getTime() - offset2 * 60_000);
}

/** @db.Date value for a YYYY-MM-DD string. */
export function dateValue(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function addDays(date: string, days: number): string {
  return new Date(dateValue(date).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const d = dateValue(date);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target.toISOString().slice(0, 10);
}

export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Whole days from `a` to `b` (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((dateValue(b).getTime() - dateValue(a).getTime()) / DAY_MS);
}

/** Default dashboard period = current month to date. */
export function resolvePeriod(q: { from?: string; to?: string }, today: string): { from: string; to: string } {
  const to = q.to ?? (q.from && q.from > today ? q.from : today);
  const from = q.from ?? startOfMonth(to);
  return { from, to };
}

export interface MonthBucket {
  key: string; // YYYY-MM
  label: string; // "Jan 26"
  start: string; // YYYY-MM-01
}

/** `count` calendar months ending with the month containing `end` (oldest first). */
export function monthBuckets(end: string, count: number): MonthBucket[] {
  const first = startOfMonth(end);
  const out: MonthBucket[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const start = addMonths(first, -i);
    const m = Number(start.slice(5, 7));
    out.push({ key: start.slice(0, 7), label: `${MONTHS[m - 1]} ${start.slice(2, 4)}`, start });
  }
  return out;
}

/** Monday of the ISO week containing `date`. */
export function startOfWeek(date: string): string {
  const dow = dateValue(date).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

export interface WeekBucket {
  weekStart: string;
  label: string; // "12 Jan"
}

/** `count` Monday-based weeks ending with the week containing `end` (oldest first). */
export function weekBuckets(end: string, count: number): WeekBucket[] {
  const last = startOfWeek(end);
  const out: WeekBucket[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const weekStart = addDays(last, -7 * i);
    out.push({ weekStart, label: `${Number(weekStart.slice(8, 10))} ${MONTHS[Number(weekStart.slice(5, 7)) - 1]}` });
  }
  return out;
}

/** Cash-basis profit estimate = collected − expenses, as a 2-dp string. */
export function cashProfit(collected: DecimalLike, expenses: DecimalLike): string {
  return dec(collected).minus(dec(expenses)).toFixed(2);
}

export const toMoney = (v: DecimalLike) => dec(v).toFixed(2);

type MonthRow = { month: string; total: DecimalLike };

function toMap(rows: MonthRow[]) {
  const map = new Map<string, Prisma.Decimal>();
  for (const r of rows) map.set(r.month, (map.get(r.month) ?? dec(0)).plus(dec(r.total)));
  return map;
}

/** Joins per-month sums (keyed YYYY-MM) into a gap-free series with a cash-basis profit. */
export function buildMonthlyFinance(
  buckets: MonthBucket[],
  invoiced: MonthRow[],
  collected: MonthRow[],
  expenses: MonthRow[],
): MonthlyFinancePoint[] {
  const inv = toMap(invoiced);
  const col = toMap(collected);
  const exp = toMap(expenses);
  return buckets.map((b) => {
    const c = col.get(b.key) ?? dec(0);
    const e = exp.get(b.key) ?? dec(0);
    return {
      month: b.key,
      label: b.label,
      invoiced: toMoney(inv.get(b.key)),
      collected: c.toFixed(2),
      expenses: e.toFixed(2),
      profit: cashProfit(c, e),
    };
  });
}

/** Gap-free monthly count series. */
export function fillMonthlyCounts(buckets: MonthBucket[], rows: { month: string; count: number | bigint }[]): MonthlyCountPoint[] {
  const map = new Map(rows.map((r) => [r.month, Number(r.count)]));
  return buckets.map((b) => ({ month: b.key, label: b.label, count: map.get(b.key) ?? 0 }));
}

/** Gap-free weekly created vs completed series. */
export function buildTaskTrend(
  buckets: WeekBucket[],
  created: { week: string; count: number | bigint }[],
  completed: { week: string; count: number | bigint }[],
): WeeklyTaskPoint[] {
  const c = new Map(created.map((r) => [r.week, Number(r.count)]));
  const d = new Map(completed.map((r) => [r.week, Number(r.count)]));
  return buckets.map((b) => ({ weekStart: b.weekStart, label: b.label, created: c.get(b.weekStart) ?? 0, completed: d.get(b.weekStart) ?? 0 }));
}

export function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

export function utilizationPercent(hours: number, capacity: number): number {
  if (capacity <= 0) return 0;
  return Math.round((hours / capacity) * 100);
}

/** Parses a task key like "WR-12" → { code: 'WR', number: 12 }. */
export function parseTaskKey(q: string): { code: string; number: number } | null {
  const m = /^\s*([A-Za-z][A-Za-z0-9_]*)-(\d{1,9})\s*$/.exec(q);
  return m ? { code: m[1]!.toUpperCase(), number: Number(m[2]) } : null;
}

/** Formats an amount for notification text, e.g. ₹1,50,000.00. */
export function formatAmount(amount: DecimalLike, currency = 'INR'): string {
  const n = dec(amount).toNumber();
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}
