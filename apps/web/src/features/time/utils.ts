import { useEffect, useState } from 'react';
import {
  formatDuration,
  isValidTimeZone,
  isoDateAddDays,
  minutesToHours,
  weekStartOf,
  zonedIsoDate,
} from '@splec/shared';
import { useAuth } from '@/lib/auth';
import { formatDate } from '@/lib/utils';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** A real calendar date in YYYY-MM-DD form (rejects e.g. 2025-02-30). */
export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** Company timezone — days and weeks are always evaluated in it. */
export function useCompanyTimezone(): string {
  const tz = useAuth().session?.tenant?.timezone;
  return isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;
}

export function browserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

/** Today (YYYY-MM-DD) in the company timezone; re-evaluated each minute so it rolls over at midnight. */
export function useToday(tz: string): string {
  const [today, setToday] = useState(() => zonedIsoDate(new Date(), tz));
  useEffect(() => {
    setToday(zonedIsoDate(new Date(), tz));
    const t = setInterval(() => setToday(zonedIsoDate(new Date(), tz)), 60_000);
    return () => clearInterval(t);
  }, [tz]);
  return today;
}

/** Re-renders every second while `active`, returning Date.now(). */
export function useNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs]);
  return now;
}

/** Server clock offset (ms) from a timer response, so elapsed time is right even with a skewed client clock. */
export function serverOffset(serverTime: string | undefined, fetchedAt: number): number {
  if (!serverTime || !fetchedAt) return 0;
  const offset = Date.parse(serverTime) - fetchedAt;
  return Number.isFinite(offset) && Math.abs(offset) > 2000 ? offset : 0;
}

/** "3 – 9 Mar 2025" / "28 Feb – 6 Mar 2025" for a Monday. */
export function weekRangeLabel(weekStart: string): string {
  const end = isoDateAddDays(weekStart, 6);
  const sameMonth = weekStart.slice(0, 7) === end.slice(0, 7);
  const sameYear = weekStart.slice(0, 4) === end.slice(0, 4);
  return `${formatDate(weekStart, sameMonth ? 'd' : sameYear ? 'd MMM' : 'd MMM yyyy')} – ${formatDate(end, 'd MMM yyyy')}`;
}

/** Day heading: "Today", "Yesterday" or "Mon, 3 Mar". */
export function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === isoDateAddDays(today, -1)) return 'Yesterday';
  return formatDate(date, 'EEE, d MMM');
}

/** Compact decimal hours for tables and charts: 90 → "1.5h", 125 → "2.1h", 0 → "0h". */
export function hoursLabel(minutes: number): string {
  return `${Math.round(minutes / 6) / 10}h`;
}

/** Decimal hours (2 dp) for charts. */
export const toHours = minutesToHours;

export { formatDuration };

export function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

type CsvCell = string | number | null | undefined;

/** RFC 4180 CSV; text cells that look like spreadsheet formulas are prefixed with `'` so they can't execute. */
export function toCsv(headers: string[], rows: CsvCell[][]): string {
  const esc = (v: CsvCell) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}

/** Client-side CSV download. */
export function downloadCsv(filename: string, headers: string[], rows: CsvCell[][]) {
  const blob = new Blob(['\ufeff', toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const REPORT_PRESETS = [
  { value: 'this_week', label: 'This week' },
  { value: 'last_week', label: 'Last week' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'last_30', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom range' },
] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number]['value'];

/** Date range of a report preset relative to `today` (company timezone). `custom` falls back to this month. */
export function reportPresetRange(preset: ReportPreset, today: string): { from: string; to: string } {
  const week = weekStartOf(today);
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (preset) {
    case 'this_week':
      return { from: week, to: today };
    case 'last_week':
      return { from: isoDateAddDays(week, -7), to: isoDateAddDays(week, -1) };
    case 'last_month': {
      const lastDay = isoDateAddDays(monthStart, -1);
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case 'last_30':
      return { from: isoDateAddDays(today, -29), to: today };
    default:
      return { from: monthStart, to: today };
  }
}
