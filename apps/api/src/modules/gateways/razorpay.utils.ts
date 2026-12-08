import { Prisma } from '@prisma/client';
import type { PaymentMethod } from '@splec/shared';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { loadEnv } from '../../core/config/env';

// Pure helpers for Razorpay: signatures, money in minor units, method mapping, masking. Unit-tested in razorpay.utils.spec.ts.

const HEX_SHA256 = /^[0-9a-f]{64}$/i;

export function hmacSha256Hex(secret: string, payload: string | Buffer): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Constant-time comparison of two hex SHA-256 digests (case-insensitive). Returns false — never throws —
 * for missing or malformed input, so attacker-controlled values can be passed straight in.
 */
export function timingSafeEqualHex(expected: string, received: unknown): boolean {
  if (typeof received !== 'string' || !HEX_SHA256.test(expected) || !HEX_SHA256.test(received)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
}

/** Checkout success signature: hex(HMAC_SHA256(`${order_id}|${payment_id}`, key_secret)). */
export function checkoutSignature(orderId: string, paymentId: string, keySecret: string): string {
  return hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
}

export function verifyCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: unknown,
  keySecret: string,
): boolean {
  return timingSafeEqualHex(checkoutSignature(orderId, paymentId, keySecret), signature);
}

/** `X-Razorpay-Signature`: hex(HMAC_SHA256(raw request body, webhook_secret)). */
export function webhookSignature(rawBody: string | Buffer, webhookSecret: string): string {
  return hmacSha256Hex(webhookSecret, rawBody);
}

export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signature: unknown,
  webhookSecret: string,
): boolean {
  return timingSafeEqualHex(webhookSignature(rawBody, webhookSecret), signature);
}

/** Currencies whose smallest unit is not 1/100 (Razorpay expects 0 or 3 decimals for these). */
const NON_CENT_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'UYI',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
  'BHD',
  'IQD',
  'JOD',
  'KWD',
  'LYD',
  'OMR',
  'TND',
]);

/** Online checkout is offered only for currencies with a 1/100 minor unit (₹ → paise), so amounts stay exact. */
export function supportsCentMinorUnit(currency: string): boolean {
  return /^[A-Z]{3}$/.test(currency) && !NON_CENT_CURRENCIES.has(currency);
}

/**
 * Exact conversion of a money amount (Decimal(14,2) / decimal string) to integer minor units:
 * "1180.60" → 118060. Throws for negative values, more than 2 decimals or unsafe integers — never rounds.
 */
export function toPaise(amount: Prisma.Decimal | string | number): number {
  let d: Prisma.Decimal;
  try {
    d = new Prisma.Decimal(typeof amount === 'string' ? amount.trim() : amount);
  } catch {
    throw new RangeError(`Invalid amount "${String(amount)}"`);
  }
  if (!d.isFinite() || d.isNegative()) throw new RangeError(`Invalid amount "${String(amount)}"`);
  if (d.decimalPlaces() > 2) throw new RangeError(`Amount ${d.toFixed()} has more than 2 decimal places`);
  const paise = d.mul(100).toNumber();
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Amount ${d.toFixed()} is too large`);
  return paise;
}

/** Integer minor units → "1180.60". */
export function fromPaise(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new RangeError(`Invalid minor-unit amount ${paise}`);
  return new Prisma.Decimal(paise).div(100).toFixed(2);
}

const METHOD_MAP: Record<string, PaymentMethod> = {
  upi: 'UPI',
  card: 'CARD',
  emi: 'CARD',
  netbanking: 'NET_BANKING',
  wallet: 'WALLET',
  bank_transfer: 'BANK_TRANSFER',
};

/** Razorpay payment `method` → Elqyra PaymentMethod (unknown methods → OTHER). */
export function mapRazorpayMethod(method: unknown): PaymentMethod {
  return (typeof method === 'string' && METHOD_MAP[method.toLowerCase()]) || 'OTHER';
}

/** `rzp_test_1A2b3C4d5E6f` → `rzp_test_••••5E6f`. */
export function maskKeyId(keyId: string): string {
  const m = /^(rzp_(?:test|live)_)(.*)$/.exec(keyId);
  const prefix = m ? m[1] : '';
  const rest = m ? m[2] : keyId;
  return `${prefix}••••${rest.length > 4 ? rest.slice(-4) : ''}`;
}

/** Razorpay `receipt` is limited to 40 characters. */
export function orderReceipt(invoiceNumber: string): string {
  return invoiceNumber.slice(0, 40);
}

function appUrl(): string {
  return loadEnv().APP_URL.replace(/\/+$/, '');
}

/** Makes an app-relative URL ("/logo.png") absolute; passes absolute https/data URLs through; null otherwise. */
export function absoluteAppUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^(https:\/\/|data:image\/)/i.test(url)) return url;
  return url.startsWith('/') && !url.startsWith('//') ? `${appUrl()}${url}` : null;
}

/** URL to add in Razorpay → Settings → Webhooks for this connection. */
export function razorpayWebhookUrl(connectionId: string): string {
  return `${appUrl()}/api/v1/webhooks/razorpay/${connectionId}`;
}

/** Public invoice payment page. */
export function payLinkUrl(token: string): string {
  return `${appUrl()}/pay/${token}`;
}
