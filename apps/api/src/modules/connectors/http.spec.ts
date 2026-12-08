import { HttpException } from '@nestjs/common';
import { ProviderHttpError, providerFetch, providerMessage, retryAfterMs, toClientError } from './http';

describe('provider HTTP helper', () => {
  afterEach(() => jest.restoreAllMocks());

  it('computes waits from Retry-After seconds, HTTP dates and backoff (capped)', () => {
    expect(retryAfterMs('2', 0)).toBe(2000);
    expect(retryAfterMs('0', 0)).toBe(0);
    expect(retryAfterMs('9999', 0)).toBe(30_000);
    expect(retryAfterMs(new Date(10_000).toUTCString(), 0, 5_000)).toBe(5_000);
    expect(retryAfterMs(null, 0)).toBe(1000);
    expect(retryAfterMs(undefined, 2)).toBe(4000);
  });

  it('retries HTTP 429 honouring Retry-After, then succeeds', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('slow down', { status: 429, headers: { 'Retry-After': '3' } }))
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    const sleeps: number[] = [];
    const res = await providerFetch<{ ok: number }>({ provider: 'Jira', url: 'https://x.atlassian.net/a', headers: {}, sleep: async (ms) => void sleeps.push(ms) });
    expect(res.data).toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([3000, 2000]);
  });

  it('gives up after 3 retries with a 429 error', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response('', { status: 429, headers: { 'Retry-After': '0' } }));
    const err = await providerFetch({ provider: 'Jira', url: 'https://x.atlassian.net/a', headers: {}, sleep: async () => undefined }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect(err.status).toBe(429);
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it('turns error bodies into readable messages and network failures into status 0', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Validation Failed', errors: [{ message: 'Hook already exists' }] }), { status: 422 }));
    await expect(providerFetch({ provider: 'GitHub', url: 'https://api.github.com/x', headers: {} })).rejects.toMatchObject({ status: 422, message: 'GitHub returned HTTP 422: Validation Failed; Hook already exists' });
    jest.spyOn(global, 'fetch').mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(providerFetch({ provider: 'GitHub', url: 'https://api.github.com/x', headers: {} })).rejects.toMatchObject({ status: 0 });
    expect(providerMessage({ errorMessages: ['No project'], errors: { jql: 'Bad JQL' } })).toBe('No project; Bad JQL');
    expect(providerMessage('<html>oops</html>')).toBeNull();
  });

  it('never maps provider failures to 401 (reserved for the Elqyra session)', () => {
    const status = (s: number) => (toClientError(new ProviderHttpError('Jira', s, 'x')) as HttpException).getStatus();
    expect(status(401)).toBe(400);
    expect(status(403)).toBe(400);
    expect(status(404)).toBe(400);
    expect(status(429)).toBe(429);
    expect(status(503)).toBe(502);
    expect(status(0)).toBe(502);
  });
});
