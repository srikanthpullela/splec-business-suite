import { INDIAN_STATES } from '@splec/shared';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LOCALE = 'en-IN';

const formatters = new Map<string, Intl.NumberFormat>();
function formatter(key: string, make: () => Intl.NumberFormat): Intl.NumberFormat {
  let f = formatters.get(key);
  if (!f) {
    f = make();
    formatters.set(key, f);
  }
  return f;
}

function toNumber(amount: string | number): number {
  const n = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(n)) throw new Error(`Invalid amount "${amount}"`);
  return n;
}

/** "118000.5" → "₹1,18,000.50" (en-IN grouping, currency symbol). */
export function formatMoney(amount: string | number, currency = 'INR'): string {
  const n = toNumber(amount);
  try {
    return formatter(
      `c:${currency}`,
      () =>
        new Intl.NumberFormat(LOCALE, {
          style: 'currency',
          currency,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
    ).format(n);
  } catch {
    return `${currency} ${formatAmount(n)}`;
  }
}

/** "118000.5" → "1,18,000.50" (no symbol — used in table cells whose header names the currency). */
export function formatAmount(amount: string | number): string {
  return formatter(
    'a',
    () => new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  ).format(toNumber(amount));
}

/** "2.500" → "2.5", "1000000" → "10,00,000". */
export function formatQuantity(quantity: string | number): string {
  return formatter('q', () => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 3 })).format(
    toNumber(quantity),
  );
}

/** "18.00" → "18%", "0" → "0%". */
export function formatPercent(value: string | number): string {
  return `${Number(toNumber(value).toFixed(2))}%`;
}

export function currencySymbol(currency = 'INR'): string {
  try {
    const parts = formatter(
      `c:${currency}`,
      () => new Intl.NumberFormat(LOCALE, { style: 'currency', currency }),
    ).formatToParts(0);
    return parts.find((p) => p.type === 'currency')?.value ?? currency;
  } catch {
    return currency;
  }
}

/** "2026-03-04" (or an ISO datetime) → "4 Mar 2026" — the same format as the web app. */
export function formatDocDate(value: string | Date): string {
  const iso = typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function stateName(code: string | null | undefined): string | null {
  if (!code) return null;
  return INDIAN_STATES.find((s) => s.code === code)?.name ?? code;
}

/** "Splec Developers" → "SD", "acme" → "A". */
export function monogram(name: string): string {
  const words = name
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (!words.length) return '?';
  const first = words[0]!.charAt(0);
  const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

/** Collapses line breaks (e.g. for email subject lines built from user-entered text). */
export function oneLine(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
