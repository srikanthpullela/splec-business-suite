import { Prisma } from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import { FixedWindowLimiter } from './fixed-window-limiter';
import {
  checkoutSignature,
  fromPaise,
  mapRazorpayMethod,
  maskKeyId,
  orderReceipt,
  supportsCentMinorUnit,
  timingSafeEqualHex,
  toPaise,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  webhookSignature,
} from './razorpay.utils';

jest.mock('node:crypto', () => {
  const actual = jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { ...actual, timingSafeEqual: jest.fn(actual.timingSafeEqual) };
});

describe('Razorpay signatures', () => {
  // Expected digests computed independently with: printf '%s' '<payload>' | openssl dgst -sha256 -hmac '<secret>'
  const KEY_SECRET = 'EnLs21M47BllR3X8PSFtjtbd';
  const CHECKOUT_SIG = 'c7a6b6e37e5fb8b5387cd93cff2f9cedbf5cb78112fd50292c56b4cecb49b80d';
  const WEBHOOK_BODY = '{"event":"payment.captured","payload":{}}';
  const WEBHOOK_SECRET = 'whsec_test_secret';
  const WEBHOOK_SIG = '05e59619d4d6a9b938b06836510e024e4a0c67f3145f88dfb9cfb351ae0693db';

  it('computes the checkout signature over "order_id|payment_id" with the key secret', () => {
    expect(checkoutSignature('order_IluGWxBm9U8zJ8', 'pay_IH4NVgf4Dreq1l', KEY_SECRET)).toBe(CHECKOUT_SIG);
    expect(
      verifyCheckoutSignature('order_IluGWxBm9U8zJ8', 'pay_IH4NVgf4Dreq1l', CHECKOUT_SIG, KEY_SECRET),
    ).toBe(true);
    expect(
      verifyCheckoutSignature(
        'order_IluGWxBm9U8zJ8',
        'pay_IH4NVgf4Dreq1l',
        CHECKOUT_SIG.toUpperCase(),
        KEY_SECRET,
      ),
    ).toBe(true);
  });

  it('rejects checkout signatures for another payment, order or secret', () => {
    expect(
      verifyCheckoutSignature('order_IluGWxBm9U8zJ8', 'pay_IH4NVgf4Dreq1m', CHECKOUT_SIG, KEY_SECRET),
    ).toBe(false);
    expect(
      verifyCheckoutSignature('order_IluGWxBm9U8zJ9', 'pay_IH4NVgf4Dreq1l', CHECKOUT_SIG, KEY_SECRET),
    ).toBe(false);
    expect(
      verifyCheckoutSignature('order_IluGWxBm9U8zJ8', 'pay_IH4NVgf4Dreq1l', CHECKOUT_SIG, 'other-secret'),
    ).toBe(false);
  });

  it('computes the webhook signature over the exact raw body (string or bytes)', () => {
    expect(webhookSignature(WEBHOOK_BODY, WEBHOOK_SECRET)).toBe(WEBHOOK_SIG);
    expect(verifyWebhookSignature(Buffer.from(WEBHOOK_BODY), WEBHOOK_SIG, WEBHOOK_SECRET)).toBe(true);
    // Re-serialising the JSON (whitespace) changes the bytes and must not verify.
    expect(
      verifyWebhookSignature('{"event": "payment.captured","payload":{}}', WEBHOOK_SIG, WEBHOOK_SECRET),
    ).toBe(false);
    expect(verifyWebhookSignature(WEBHOOK_BODY, WEBHOOK_SIG, 'wrong-secret')).toBe(false);
  });

  it('timing-safe compare never throws on missing, malformed or different-length input', () => {
    expect(timingSafeEqualHex(WEBHOOK_SIG, WEBHOOK_SIG)).toBe(true);
    expect(timingSafeEqualHex(WEBHOOK_SIG, undefined)).toBe(false);
    expect(timingSafeEqualHex(WEBHOOK_SIG, null)).toBe(false);
    expect(timingSafeEqualHex(WEBHOOK_SIG, ['a'])).toBe(false);
    expect(timingSafeEqualHex(WEBHOOK_SIG, '')).toBe(false);
    expect(timingSafeEqualHex(WEBHOOK_SIG, WEBHOOK_SIG.slice(0, 63))).toBe(false);
    expect(timingSafeEqualHex(WEBHOOK_SIG, `${WEBHOOK_SIG}00`)).toBe(false);
    expect(timingSafeEqualHex(WEBHOOK_SIG, `${WEBHOOK_SIG.slice(0, 63)}g`)).toBe(false);
    expect(timingSafeEqualHex(WEBHOOK_SIG, `${WEBHOOK_SIG.slice(0, 63)}e`)).toBe(false);
  });

  it('compares equal-length digests with crypto.timingSafeEqual, never with string equality', () => {
    const spy = jest.mocked(timingSafeEqual);
    spy.mockClear();
    expect(verifyWebhookSignature(WEBHOOK_BODY, WEBHOOK_SIG, WEBHOOK_SECRET)).toBe(true);
    expect(
      verifyCheckoutSignature(
        'order_IluGWxBm9U8zJ8',
        'pay_IH4NVgf4Dreq1l',
        CHECKOUT_SIG.replace(/.$/, '0'),
        KEY_SECRET,
      ),
    ).toBe(false);
    expect(spy).toHaveBeenCalledTimes(2);
    for (const [a, b] of spy.mock.calls)
      expect([(a as Buffer).length, (b as Buffer).length]).toEqual([32, 32]);
  });
});

describe('money in minor units (paise)', () => {
  it('converts decimal strings and Prisma Decimals exactly', () => {
    expect(toPaise('1180.60')).toBe(118060);
    expect(toPaise('107380.60')).toBe(10738060);
    expect(toPaise('0.01')).toBe(1);
    expect(toPaise('1')).toBe(100);
    expect(toPaise('0')).toBe(0);
    expect(toPaise(new Prisma.Decimal('57380.6'))).toBe(5738060);
    expect(toPaise(new Prisma.Decimal('0.29'))).toBe(29); // 0.29 * 100 = 28.999999999999996 in floats
    expect(toPaise('999999999999.99')).toBe(99999999999999);
    expect(toPaise(19.99)).toBe(1999);
  });

  it('refuses to round or accept invalid amounts', () => {
    expect(() => toPaise('10.005')).toThrow(RangeError);
    expect(() => toPaise('-1.00')).toThrow(RangeError);
    expect(() => toPaise('abc')).toThrow(RangeError);
    expect(() => toPaise('')).toThrow(RangeError);
    expect(() => toPaise(Number.NaN)).toThrow(RangeError);
    expect(() => toPaise('1e20')).toThrow(RangeError);
  });

  it('converts back to a 2-dp string', () => {
    expect(fromPaise(118060)).toBe('1180.60');
    expect(fromPaise(1)).toBe('0.01');
    expect(fromPaise(0)).toBe('0.00');
    expect(() => fromPaise(1.5)).toThrow(RangeError);
    expect(() => fromPaise(-1)).toThrow(RangeError);
    for (const v of ['0.07', '12.34', '5000.00', '107380.60']) expect(fromPaise(toPaise(v))).toBe(v);
  });

  it('offers online payment only for currencies with a 1/100 minor unit', () => {
    expect(supportsCentMinorUnit('INR')).toBe(true);
    expect(supportsCentMinorUnit('USD')).toBe(true);
    expect(supportsCentMinorUnit('JPY')).toBe(false);
    expect(supportsCentMinorUnit('KWD')).toBe(false);
    expect(supportsCentMinorUnit('inr')).toBe(false);
  });
});

describe('Razorpay mapping helpers', () => {
  it('maps Razorpay payment methods', () => {
    expect(mapRazorpayMethod('upi')).toBe('UPI');
    expect(mapRazorpayMethod('card')).toBe('CARD');
    expect(mapRazorpayMethod('emi')).toBe('CARD');
    expect(mapRazorpayMethod('netbanking')).toBe('NET_BANKING');
    expect(mapRazorpayMethod('wallet')).toBe('WALLET');
    expect(mapRazorpayMethod('paylater')).toBe('OTHER');
    expect(mapRazorpayMethod(undefined)).toBe('OTHER');
  });

  it('masks key ids and limits receipts to 40 characters', () => {
    expect(maskKeyId('rzp_test_1A2b3C4d5E6f')).toBe('rzp_test_••••5E6f');
    expect(maskKeyId('rzp_live_ABCDEFGH')).toBe('rzp_live_••••EFGH');
    expect(maskKeyId('rzp_test_abc')).toBe('rzp_test_••••');
    expect(orderReceipt('INV/2026-27/0001')).toBe('INV/2026-27/0001');
    expect(orderReceipt('X'.repeat(60))).toHaveLength(40);
  });
});

describe('FixedWindowLimiter', () => {
  it('allows `limit` hits per key per window, then resets', () => {
    const l = new FixedWindowLimiter(2, 1000);
    expect([l.hit('a', 0), l.hit('a', 10), l.hit('a', 20)]).toEqual([true, true, false]);
    expect(l.hit('b', 20)).toBe(true);
    expect(l.hit('a', 1000)).toBe(true);
  });
});
