import type { ApiErrorBody, TokenResponse } from '@splec/shared';

export const API_BASE = '/api/v1';
const CSRF_HEADER = { 'X-Splec-CSRF': '1' } as const;

/** Endpoints where a 401 means "bad credentials/token", not "access token expired". */
const NO_REFRESH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/mfa/login',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/verify-email',
  '/auth/config',
  '/auth/demo-login',
  '/invitations/token/',
];

export interface FieldIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(status: number, message: string, init: { code?: string; details?: unknown; requestId?: string } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId;
  }

  get isNetworkError() {
    return this.status === 0;
  }

  /** Field-level validation issues (zod) normalised to dotted paths. */
  get fieldIssues(): FieldIssue[] {
    const raw = Array.isArray(this.details)
      ? this.details
      : this.details && typeof this.details === 'object' && Array.isArray((this.details as { issues?: unknown }).issues)
        ? ((this.details as { issues: unknown[] }).issues)
        : [];
    const out: FieldIssue[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const { path, message } = item as { path?: unknown; message?: unknown };
      if (typeof message !== 'string') continue;
      const p = Array.isArray(path) ? path.map(String).join('.') : typeof path === 'string' ? path : '';
      out.push({ path: p, message });
    }
    return out;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

/** Human-friendly message for any thrown value. */
export function apiErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return 'Unable to reach the server. Check your connection and try again.';
    if (err.status === 429) return err.message || 'Too many requests. Please wait a moment and try again.';
    if (err.status >= 500 && !err.message) return 'The server ran into a problem. Please try again shortly.';
    return err.message || fallback;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

// ---------------------------------------------------------------------------
// Access token (memory only — never persisted)
// ---------------------------------------------------------------------------
let accessToken: string | null = null;
let accessTokenExpiresAt: number | null = null;
type TokenListener = (token: string | null, expiresAt: number | null) => void;
const tokenListeners = new Set<TokenListener>();

export function getAccessToken() {
  return accessToken;
}

export function getAccessTokenExpiresAt() {
  return accessTokenExpiresAt;
}

export function setAccessToken(token: TokenResponse | null) {
  accessToken = token?.accessToken ?? null;
  accessTokenExpiresAt = token ? Date.now() + token.expiresIn * 1000 : null;
  tokenListeners.forEach((l) => l(accessToken, accessTokenExpiresAt));
}

export function onAccessTokenChange(listener: TokenListener): () => void {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
}

let sessionExpiredHandler: (() => void) | null = null;

/** Registered by AuthProvider; called when the refresh token is no longer valid. */
export function setSessionExpiredHandler(handler: (() => void) | null) {
  sessionExpiredHandler = handler;
}

function handleSessionExpired() {
  setAccessToken(null);
  if (sessionExpiredHandler) {
    sessionExpiredHandler();
    return;
  }
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    const next = window.location.pathname + window.location.search;
    window.location.assign(`/login?next=${encodeURIComponent(next)}`);
  }
}

// ---------------------------------------------------------------------------
// Refresh (single-flight)
// ---------------------------------------------------------------------------
let refreshInFlight: Promise<TokenResponse | null> | null = null;

/**
 * Exchanges the httpOnly refresh cookie for a new access token. Concurrent callers share
 * one request. Resolves `null` when there is no valid session (never throws).
 */
export function refreshAccessToken(): Promise<TokenResponse | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { Accept: 'application/json', ...CSRF_HEADER },
        });
        if (!res.ok) {
          setAccessToken(null);
          return null;
        }
        const data = (await res.json()) as TokenResponse;
        setAccessToken(data);
        return data;
      } catch {
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------
export type QueryValue = string | number | boolean | null | undefined | readonly (string | number)[];

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  cache?: RequestCache;
  /** Skip the automatic refresh-and-retry on 401. */
  skipRefresh?: boolean;
}

export function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) value.forEach((v) => sp.append(key, String(v)));
    else sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function parseError(res: Response): Promise<ApiError> {
  let body: Partial<ApiErrorBody> | null = null;
  try {
    body = (await res.json()) as Partial<ApiErrorBody>;
  } catch {
    body = null;
  }
  const message =
    (typeof body?.message === 'string' && body.message) ||
    (Array.isArray(body?.message) ? (body.message as string[]).join(', ') : '') ||
    defaultMessageFor(res.status);
  return new ApiError(res.status, message, {
    code: body?.code,
    details: body?.details,
    requestId: body?.requestId ?? res.headers.get('x-request-id') ?? undefined,
  });
}

function defaultMessageFor(status: number): string {
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return 'The requested resource was not found.';
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status >= 500) return 'The server ran into a problem. Please try again shortly.';
  return 'Request failed.';
}

async function request<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  const url = `${API_BASE}${path}${buildQuery(opts.query)}`;
  const canRefresh = !opts.skipRefresh && !NO_REFRESH_PATHS.some((p) => path.startsWith(p));

  let tokenUsed: string | null = null;
  const send = () => {
    tokenUsed = accessToken;
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    if (path.startsWith('/auth/')) Object.assign(headers, CSRF_HEADER);
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(url, {
      method,
      headers,
      credentials: 'include',
      signal: opts.signal,
      cache: opts.cache,
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
  };

  let res: Response;
  try {
    res = await send();
    if (res.status === 401 && canRefresh) {
      // Another request may already have rotated the token while this one was in flight.
      const alreadyRotated = accessToken !== null && accessToken !== tokenUsed;
      if (!alreadyRotated) {
        const refreshed = await refreshAccessToken();
        if (!refreshed) {
          handleSessionExpired();
          throw await parseError(res);
        }
      }
      res = await send();
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Unable to reach the server. Check your connection and try again.', { code: 'NETWORK_ERROR' });
  }

  if (!res.ok) throw await parseError(res);
  if (res.status === 204 || res.status === 205) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('POST', path, body, opts),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PUT', path, body, opts),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PATCH', path, body, opts),
  delete: <T = void>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, undefined, opts),
};

/** Test helper: resets module state between tests. */
export function __resetApiStateForTests() {
  accessToken = null;
  accessTokenExpiresAt = null;
  refreshInFlight = null;
  sessionExpiredHandler = null;
  tokenListeners.clear();
}
