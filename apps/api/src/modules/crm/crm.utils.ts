import { BadRequestException } from '@nestjs/common';
import { INDIAN_STATES, type PipelineStageType } from '@splec/shared';

/** Gap used between lead positions inside a pipeline column. */
export const POSITION_GAP = 1024;
/** Below this gap fractional positions are renumbered to keep precision. */
export const MIN_POSITION_GAP = 1e-6;

/**
 * Returns a fractional position strictly between `prev` and `next` (either may be absent),
 * or `null` when the gap is too small and the column must be renumbered.
 */
export function positionBetween(prev: number | undefined, next: number | undefined): number | null {
  if (prev === undefined && next === undefined) return POSITION_GAP;
  if (prev === undefined) return next! - POSITION_GAP;
  if (next === undefined) return prev + POSITION_GAP;
  if (next - prev < MIN_POSITION_GAP) return null;
  return (prev + next) / 2;
}

/**
 * Every pipeline must keep at least one OPEN, one WON and one LOST stage.
 * Throws 400 PIPELINE_INVARIANT when the given set of stage types violates that.
 */
export function assertPipelineInvariant(types: PipelineStageType[]): void {
  const missing = (['OPEN', 'WON', 'LOST'] as const).filter((t) => !types.includes(t));
  if (missing.length) {
    throw new BadRequestException({
      message: `The pipeline must keep at least one ${missing.map((m) => m.toLowerCase()).join(', ')} stage`,
      code: 'PIPELINE_INVARIANT',
      details: { missing },
    });
  }
}

/** GSTIN's first two digits are the GST state code. */
export function stateCodeFromGstin(gstin: string | null | undefined): string | null {
  if (!gstin || !/^[0-9]{2}/.test(gstin)) return null;
  const code = gstin.slice(0, 2);
  return INDIAN_STATES.some((s) => s.code === code) ? code : null;
}

export function stateNameForCode(code: string | null | undefined): string | null {
  if (!code) return null;
  return INDIAN_STATES.find((s) => s.code === code)?.name ?? null;
}

/** Won ÷ (won + lost) as a percentage with one decimal; 0 when nothing is closed yet. */
export function conversionRate(won: number, lost: number): number {
  const closed = won + lost;
  if (!closed) return 0;
  return Math.round((won / closed) * 1000) / 10;
}

/** `YYYY-MM` of a date in the given IANA timezone. */
export function monthKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  return `${y}-${m}`;
}

/** The last `count` month keys ending with the month of `now` (oldest first). */
export function lastMonthKeys(now: Date, timeZone: string, count = 6): string[] {
  const [y, m] = monthKey(now, timeZone).split('-').map(Number);
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/** Default lead title when none is provided. */
export function defaultLeadTitle(input: { contactName: string; companyName?: string | null; interestedServices?: string[] }): string {
  const who = input.companyName?.trim() || input.contactName.trim();
  const what = input.interestedServices?.[0];
  return (what ? `${who} — ${what}` : who).slice(0, 200);
}

/** Lower-cased, whitespace-collapsed name for duplicate matching. */
export function normaliseName(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}
