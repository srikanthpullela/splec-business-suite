import type { InvoiceStatus } from '@splec/shared';

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n]!;
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? twoDigits(r) : ''].filter(Boolean).join(' ');
}

/** Integer → words using the Indian numbering system (thousand, lakh, crore). */
export function integerToIndianWords(value: bigint): string {
  if (value === 0n) return 'Zero';
  const parts: string[] = [];
  let n = value;
  const crore = n / 10_000_000n;
  n %= 10_000_000n;
  if (crore > 0n) parts.push(`${integerToIndianWords(crore)} Crore`);
  const lakh = Number(n / 100_000n);
  n %= 100_000n;
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  const thousand = Number(n / 1000n);
  n %= 1000n;
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n > 0n) parts.push(threeDigits(Number(n)));
  return parts.join(' ');
}

const CURRENCY_WORDS: Record<string, [string, string]> = {
  INR: ['Rupees', 'Paise'],
  USD: ['US Dollars', 'Cents'],
  EUR: ['Euros', 'Cents'],
  GBP: ['Pounds', 'Pence'],
  AED: ['Dirhams', 'Fils'],
};

/** "118000.50" → "Indian Rupees One Lakh Eighteen Thousand and Fifty Paise Only". */
export function amountInWords(amount: string, currency = 'INR'): string {
  const [major, minor] = CURRENCY_WORDS[currency] ?? [currency, 'Cents'];
  const [i = '0', f = ''] = amount.replace(/^-/, '').split('.');
  const rupees = BigInt(i || '0');
  const paise = Number((f + '00').slice(0, 2));
  const label = currency === 'INR' ? 'Indian Rupees' : major;
  const main = `${label} ${integerToIndianWords(rupees)}`;
  return `${main}${paise ? ` and ${twoDigits(paise)} ${minor}` : ''} Only`;
}

/** Client-side CSV download (RFC 4180 quoting). */
export function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Status shown to users: unpaid past-due invoices read as OVERDUE even before the hourly sweep. */
export function displayStatus(inv: { status: InvoiceStatus; isOverdue: boolean }): InvoiceStatus {
  return inv.isOverdue && inv.status !== 'OVERDUE' ? 'OVERDUE' : inv.status;
}

export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isDraftNumber(n: string) {
  return n.startsWith('DRAFT-');
}
