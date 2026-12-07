const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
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

/** Non-negative integer → words in the Indian numbering system (thousand, lakh, crore). */
export function integerToIndianWords(value: bigint): string {
  if (value < 0n) return `Minus ${integerToIndianWords(-value)}`;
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

const CURRENCY_WORDS: Record<string, [major: string, minor: string]> = {
  INR: ['Indian Rupees', 'Paise'],
  USD: ['US Dollars', 'Cents'],
  EUR: ['Euros', 'Cents'],
  GBP: ['Pounds', 'Pence'],
  AED: ['Dirhams', 'Fils'],
};

/**
 * Decimal money string → words, matching the web document exactly:
 * "118000.50" → "Indian Rupees One Lakh Eighteen Thousand and Fifty Paise Only".
 */
export function amountInWords(amount: string, currency = 'INR'): string {
  const [major, minor] = CURRENCY_WORDS[currency] ?? [currency, 'Cents'];
  const clean = amount.trim().replace(/^-/, '');
  if (!/^\d*(\.\d*)?$/.test(clean)) throw new Error(`Invalid amount "${amount}"`);
  const [i = '0', f = ''] = clean.split('.');
  const whole = BigInt(i || '0');
  const fraction = Number((f + '00').slice(0, 2));
  return `${major} ${integerToIndianWords(whole)}${fraction ? ` and ${twoDigits(fraction)} ${minor}` : ''} Only`;
}
