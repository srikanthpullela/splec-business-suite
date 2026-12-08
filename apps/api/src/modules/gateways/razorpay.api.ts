import { Injectable } from '@nestjs/common';

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
}

export interface RazorpayOrderEntity {
  id: string;
  entity: 'order';
  amount: number;
  amount_paid?: number;
  amount_due?: number;
  currency: string;
  receipt: string | null;
  status: string;
  notes?: unknown;
  created_at?: number;
}

/** Subset of the Razorpay payment entity Elqyra relies on. Card/UPI credentials are never part of it. */
export interface RazorpayPaymentEntity {
  id: string;
  entity?: 'payment';
  amount: number;
  currency: string;
  /** created | authorized | captured | refunded | failed */
  status: string;
  order_id: string | null;
  method?: string | null;
  captured?: boolean;
  email?: string | null;
  contact?: string | null;
  error_code?: string | null;
  error_description?: string | null;
  created_at?: number;
}

export type RazorpayErrorKind = 'auth' | 'not_found' | 'request' | 'unavailable';

/** Razorpay API failure. `message` is Razorpay's description (never contains credentials). */
export class RazorpayApiError extends Error {
  constructor(
    readonly kind: RazorpayErrorKind,
    message: string,
    readonly httpStatus: number | null,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'RazorpayApiError';
  }
}

const TIMEOUT_MS = 15_000;

/** Minimal Razorpay REST client (global fetch, HTTP Basic auth with the company's own key pair). */
@Injectable()
export class RazorpayApi {
  static readonly BASE_URL = 'https://api.razorpay.com/v1';

  /** Cheapest authenticated call — used to validate a key pair. */
  listOrders(creds: RazorpayCredentials, count = 1) {
    return this.request<{ items?: RazorpayOrderEntity[] }>(creds, 'GET', `/orders?count=${count}`);
  }

  createOrder(
    creds: RazorpayCredentials,
    body: { amount: number; currency: string; receipt: string; notes: Record<string, string> },
  ) {
    return this.request<RazorpayOrderEntity>(creds, 'POST', '/orders', body);
  }

  fetchPayment(creds: RazorpayCredentials, paymentId: string) {
    return this.request<RazorpayPaymentEntity>(creds, 'GET', `/payments/${encodeURIComponent(paymentId)}`);
  }

  fetchOrderPayments(creds: RazorpayCredentials, orderId: string) {
    return this.request<{ items?: RazorpayPaymentEntity[] }>(
      creds,
      'GET',
      `/orders/${encodeURIComponent(orderId)}/payments`,
    );
  }

  private async request<T>(
    creds: RazorpayCredentials,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${RazorpayApi.BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new RazorpayApiError('unavailable', 'Could not reach Razorpay', null);
    }
    const text = await res.text().catch(() => '');
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (res.ok) {
      if (!data || typeof data !== 'object')
        throw new RazorpayApiError('unavailable', 'Unexpected response from Razorpay', res.status);
      return data as T;
    }
    const err = (data as { error?: { code?: unknown; description?: unknown } } | null)?.error;
    const description =
      typeof err?.description === 'string' && err.description
        ? err.description.slice(0, 300)
        : `Razorpay returned HTTP ${res.status}`;
    const code = typeof err?.code === 'string' ? err.code : undefined;
    if (res.status === 401) throw new RazorpayApiError('auth', description, res.status, code);
    if (res.status === 404) throw new RazorpayApiError('not_found', description, res.status, code);
    if (res.status === 429 || res.status >= 500)
      throw new RazorpayApiError('unavailable', description, res.status, code);
    throw new RazorpayApiError('request', description, res.status, code);
  }
}
