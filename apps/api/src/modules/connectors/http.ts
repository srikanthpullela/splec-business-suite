import { BadGatewayException, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

/** Error returned by a third-party API (status 0 = network error / timeout). */
export class ProviderHttpError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'ProviderHttpError';
  }
}

export interface ProviderRequest {
  /** Display name used in error messages ("GitHub", "Jira"). */
  provider: string;
  url: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  headers: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  /** Retries after HTTP 429 (honouring Retry-After). Default 3. */
  maxRetries?: number;
  /** `manual` turns redirects into errors (used for user-supplied hosts). */
  redirect?: 'follow' | 'manual';
  sleep?: (ms: number) => Promise<void>;
}

export interface ProviderResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

const MAX_RETRY_AFTER_MS = 30_000;
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Milliseconds to wait before retrying: `Retry-After` (seconds or HTTP date), else exponential backoff. */
export function retryAfterMs(header: string | null | undefined, attempt: number, now = Date.now()): number {
  if (header) {
    const seconds = Number(header.trim());
    if (header.trim() !== '' && Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
    const at = Date.parse(header);
    if (!Number.isNaN(at)) return Math.min(Math.max(0, at - now), MAX_RETRY_AFTER_MS);
  }
  return Math.min(1000 * 2 ** attempt, MAX_RETRY_AFTER_MS);
}

/** Extracts a readable message from GitHub (`message`, `errors[]`) or Jira (`errorMessages[]`, `errors{}`) error bodies. */
export function providerMessage(data: unknown): string | null {
  if (typeof data === 'string') {
    const text = data.trim();
    return text && text.length <= 300 && !text.startsWith('<') ? text : null;
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as { message?: unknown; errors?: unknown; errorMessages?: unknown };
  const parts: string[] = [];
  if (typeof d.message === 'string') parts.push(d.message);
  if (Array.isArray(d.errorMessages)) parts.push(...d.errorMessages.filter((m): m is string => typeof m === 'string'));
  if (Array.isArray(d.errors)) {
    for (const e of d.errors) {
      if (typeof e === 'string') parts.push(e);
      else if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') parts.push((e as { message: string }).message);
    }
  } else if (d.errors && typeof d.errors === 'object') {
    parts.push(...Object.values(d.errors).filter((m): m is string => typeof m === 'string'));
  }
  const joined = [...new Set(parts.map((p) => p.trim()).filter(Boolean))].join('; ');
  return joined ? joined.slice(0, 500) : null;
}

function isRateLimited(res: Response) {
  return res.status === 429 || (res.status === 403 && res.headers.has('retry-after'));
}

/**
 * JSON request to a third-party API with a timeout and up to `maxRetries` retries on HTTP 429
 * (sleeping for `Retry-After`). Throws `ProviderHttpError` for non-2xx responses and network failures.
 */
export async function providerFetch<T>(req: ProviderRequest): Promise<ProviderResponse<T>> {
  const maxRetries = req.maxRetries ?? 3;
  const sleep = req.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(req.url, {
        method: req.method ?? 'GET',
        headers: req.body === undefined ? req.headers : { ...req.headers, 'Content-Type': 'application/json' },
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
        redirect: req.redirect ?? 'follow',
        signal: AbortSignal.timeout(req.timeoutMs ?? 15_000),
      });
    } catch (err) {
      const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
      throw new ProviderHttpError(req.provider, 0, `${req.provider} could not be reached (${timedOut ? 'timed out' : 'network error'})`);
    }
    if (isRateLimited(res)) {
      const wait = retryAfterMs(res.headers.get('retry-after'), attempt);
      await res.body?.cancel().catch(() => undefined);
      if (attempt < maxRetries) {
        await sleep(wait);
        continue;
      }
      throw new ProviderHttpError(req.provider, 429, `${req.provider} is rate limiting requests`, wait);
    }
    const text = await res.text().catch(() => '');
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (res.status >= 300 && res.status < 400) {
      throw new ProviderHttpError(req.provider, res.status, `${req.provider} responded with an unexpected redirect (HTTP ${res.status})`);
    }
    if (!res.ok) {
      const detail = providerMessage(data);
      throw new ProviderHttpError(req.provider, res.status, `${req.provider} returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    return { status: res.status, data: data as T, headers: res.headers };
  }
}

export interface ProviderErrorHints {
  /** Message for 401 (credentials rejected). */
  unauthorized?: string;
  forbidden?: string;
  notFound?: string;
}

/**
 * Maps a provider failure to an API error for Elqyra clients. Never returns 401 — that status is
 * reserved for Elqyra's own session and would sign the user out of the web app.
 */
export function toClientError(err: unknown, hints: ProviderErrorHints = {}): HttpException {
  if (err instanceof HttpException) return err;
  if (!(err instanceof ProviderHttpError)) return new BadGatewayException({ message: 'The external service request failed', code: 'PROVIDER_ERROR' });
  const p = err.provider;
  const code = p.toUpperCase().replace(/[^A-Z]/g, '');
  switch (true) {
    case err.status === 401:
      return new BadRequestException({ message: hints.unauthorized ?? `${p} rejected the stored credentials. Reconnect ${p} with a valid token.`, code: `${code}_AUTH_FAILED` });
    case err.status === 403:
      return new BadRequestException({ message: hints.forbidden ?? `${p} denied access. ${err.message}`, code: `${code}_FORBIDDEN` });
    case err.status === 404:
      return new BadRequestException({ message: hints.notFound ?? `${p} could not find that resource`, code: `${code}_NOT_FOUND` });
    case err.status === 429:
      return new HttpException({ message: `${p} is rate limiting requests. Try again in a few minutes.`, code: `${code}_RATE_LIMITED` }, HttpStatus.TOO_MANY_REQUESTS);
    case err.status === 0 || err.status >= 500:
      return new BadGatewayException({ message: `${p} is unavailable right now. ${err.message}. Try again later.`, code: `${code}_UNAVAILABLE` });
    default:
      return new BadRequestException({ message: err.message, code: `${code}_REJECTED` });
  }
}

/** Short, safe text for `lastError` / event logs. */
export function errorText(err: unknown): string {
  if (err instanceof HttpException) {
    const r = err.getResponse();
    const msg = typeof r === 'string' ? r : (r as { message?: unknown }).message;
    return String(Array.isArray(msg) ? msg.join(', ') : (msg ?? err.message)).slice(0, 500);
  }
  if (err instanceof ProviderHttpError) return err.message.slice(0, 500);
  return 'Unexpected error while talking to the provider';
}
