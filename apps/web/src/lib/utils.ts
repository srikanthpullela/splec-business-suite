import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { format, formatDistanceToNowStrict, isValid, parseISO } from 'date-fns';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Formats a decimal string or number as money. Returns '—' for empty/invalid input. */
export function formatCurrency(
  amount: string | number | null | undefined,
  currency = 'INR',
  locale = 'en-IN',
  options: Intl.NumberFormatOptions = {},
): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(n)) return '—';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      ...options,
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

/** Compact money for KPIs: ₹12.5L / ₹1.2Cr in en-IN, $12.5K elsewhere. */
export function formatCompactCurrency(amount: string | number | null | undefined, currency = 'INR', locale = 'en-IN') {
  return formatCurrency(amount, currency, locale, {
    notation: 'compact',
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}

export function formatNumber(value: number | string | null | undefined, locale = 'en-IN'): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? new Intl.NumberFormat(locale).format(n) : '—';
}

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : typeof value === 'string' ? parseISO(value) : new Date(value);
  return isValid(d) ? d : null;
}

/** `formatDate('2026-03-04')` → "4 Mar 2026". Pass a date-fns pattern to customise. */
export function formatDate(value: string | number | Date | null | undefined, pattern = 'd MMM yyyy'): string {
  const d = toDate(value);
  return d ? format(d, pattern) : '—';
}

export function formatDateTime(value: string | number | Date | null | undefined): string {
  return formatDate(value, 'd MMM yyyy, h:mm a');
}

/** "3 minutes ago" / "in 2 days". */
export function formatRelative(value: string | number | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '—';
  if (Math.abs(Date.now() - d.getTime()) < 45_000) return 'just now';
  return formatDistanceToNowStrict(d, { addSuffix: true });
}

/** "Asha Rao" → "AR", "splec" → "S", "" → "?". */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

export function fullName(p: { firstName?: string | null; lastName?: string | null } | null | undefined): string {
  return [p?.firstName, p?.lastName].filter(Boolean).join(' ');
}

/** Deterministic small hash, used for avatar colours. */
export function hashString(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (Math.imul(31, h) + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Only allow same-origin relative redirects (prevents open-redirects via `?next=`). */
export function safeRedirect(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}

const LAYOUT_CLASS = /^(?:[a-z0-9-]+:)*-?(?:w-|min-w-|max-w-|flex-|basis-|grow|shrink|self-|order-|col-|row-|m[trblxy]?-)/;

/**
 * Splits a className into layout classes (width, flex, margin…) that belong on a wrapper element
 * and the remaining classes for the inner control. Used by inputs/selects that render a wrapper.
 */
export function splitLayoutClasses(className?: string): { outer: string; inner: string } {
  const outer: string[] = [];
  const inner: string[] = [];
  for (const c of (className ?? '').split(/\s+/).filter(Boolean)) (LAYOUT_CLASS.test(c) ? outer : inner).push(c);
  return { outer: outer.join(' '), inner: inner.join(' ') };
}
