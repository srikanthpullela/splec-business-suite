import type {
  ApiErrorBody,
  PublicPayInvoiceDto,
  PublicPayOrderDto,
  PublicPayVerifyResultDto,
  RazorpayVerifyInput,
} from '@splec/shared';
import { API_BASE, ApiError } from '@/lib/api';

// Public pay page API. Deliberately plain `fetch` (no bearer token, no cookies, no refresh): the link token
// in the URL is the only credential, and payers are usually not Elqyra users.

async function call<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/public/pay/${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Unable to reach the server. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
    });
  }
  const text = await res.text().catch(() => '');
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const b = data as Partial<ApiErrorBody> | null;
    const fallback =
      res.status === 429
        ? 'Too many attempts. Please wait a minute and try again.'
        : 'Something went wrong. Please try again.';
    throw new ApiError(res.status, (typeof b?.message === 'string' && b.message) || fallback, {
      code: b?.code,
      details: b?.details,
      requestId: b?.requestId,
    });
  }
  return data as T;
}

const enc = encodeURIComponent;

export const publicPayApi = {
  invoice: (token: string, signal?: AbortSignal) =>
    call<PublicPayInvoiceDto>('GET', enc(token), undefined, signal),
  createOrder: (token: string) => call<PublicPayOrderDto>('POST', `${enc(token)}/order`, {}),
  verify: (token: string, body: RazorpayVerifyInput) =>
    call<PublicPayVerifyResultDto>('POST', `${enc(token)}/verify`, body),
};

export const publicPayKeys = { invoice: (token: string) => ['public-pay', token] as const };
