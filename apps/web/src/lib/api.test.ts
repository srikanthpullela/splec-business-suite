import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetApiStateForTests, api, ApiError, getAccessToken, setAccessToken, setSessionExpiredHandler } from './api';

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('api client', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    __resetApiStateForTests();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('attaches the bearer token and parses JSON', async () => {
    setAccessToken({ accessToken: 'tok-1', expiresIn: 900 });
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await expect(api.get('/projects', { query: { page: 2, q: '' } })).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/projects?page=2');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');
    expect(init?.credentials).toBe('include');
  });

  it('refreshes once for concurrent 401s and retries each request', async () => {
    setAccessToken({ accessToken: 'expired', expiresIn: 900 });
    let refreshCalls = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++;
        expect((init?.headers as Record<string, string>)['X-Splec-CSRF']).toBe('1');
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { accessToken: 'fresh', expiresIn: 900 });
      }
      if (auth !== 'Bearer fresh') return json(401, { statusCode: 401, error: 'Unauthorized', message: 'expired' });
      return json(200, { url });
    });

    const results = await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(refreshCalls).toBe(1);
    expect(results).toEqual([{ url: '/api/v1/a' }, { url: '/api/v1/b' }, { url: '/api/v1/c' }]);
    expect(getAccessToken()).toBe('fresh');
  });

  it('calls the session-expired handler when refresh fails', async () => {
    const onExpired = vi.fn();
    setSessionExpiredHandler(onExpired);
    setAccessToken({ accessToken: 'expired', expiresIn: 900 });
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh')
        ? json(401, { statusCode: 401, error: 'Unauthorized', message: 'no session' })
        : json(401, { statusCode: 401, error: 'Unauthorized', message: 'expired' }),
    );
    await expect(api.get('/me')).rejects.toBeInstanceOf(ApiError);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
  });

  it('does not refresh for auth endpoints and exposes field issues', async () => {
    fetchMock.mockResolvedValueOnce(
      json(400, {
        statusCode: 400,
        error: 'Bad Request',
        message: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: [{ path: ['owner', 'email'], message: 'Taken' }],
        requestId: 'req-1',
      }),
    );
    const err = await api.post('/auth/login', { email: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.status).toBe(400);
    expect(apiErr.code).toBe('VALIDATION_ERROR');
    expect(apiErr.requestId).toBe('req-1');
    expect(apiErr.fieldIssues).toEqual([{ path: 'owner.email', message: 'Taken' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps network failures to status 0', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const err = (await api.get('/x').catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(0);
  });
});
