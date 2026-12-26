import 'reflect-metadata';
import { REQUIRED_PERMISSIONS } from '../../../core/auth/auth.decorators';
import { requestContextStorage, type AuthContext } from '../../../core/context/request-context';
import type { Db } from '../../../core/db/db.service';
import type { ConnectionStore } from '../connection-store';
import { WhereConnector, WhereController } from './where';

const credentials = { projectRef: 'abcdefghijklmnopqrst', secret: 'a'.repeat(64) };
const metrics = { version: 1, generated_at: '2026-12-26T12:00:00.000Z', profiles: 5, active_trips: 2, active_trip_memberships: 3, active_trip_members: 2 };
const auth: AuthContext = {
  userId: 'user-a', email: 'a@example.test', name: 'A', isPlatformAdmin: false, tenantId: 'tenant-a',
  membershipId: 'membership-a', roleKey: 'owner', isOwner: true, permissions: new Set(), sessionFamilyId: null,
};
const run = <T>(fn: () => T) => requestContextStorage.run({ requestId: 'test', auth }, fn);

describe('WHERE connector', () => {
  const tx = { integrationConnection: { create: jest.fn(), update: jest.fn() } };
  const db = { tenant: jest.fn((fn: (value: typeof tx) => unknown) => fn(tx)) };
  const store = {
    find: jest.fn(), lock: jest.fn(), assertWithinPlanLimit: jest.fn(),
    encrypt: jest.fn(() => 'encrypted'), decrypt: jest.fn(), toConnectionDto: jest.fn(),
  };
  const connector = new WhereConnector(db as unknown as Db, store as unknown as ConnectionStore);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date(metrics.generated_at));
  });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  it('requires both permissions for metrics and integration view for status', () => {
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS, WhereController.prototype.metrics)).toEqual(['dashboard.view', 'integrations.view']);
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS, WhereController.prototype.status)).toEqual(['integrations.view']);
  });

  it('returns unconfigured without contacting WHERE', async () => {
    store.find.mockResolvedValue(null);
    const fetch = jest.spyOn(global, 'fetch');
    await expect(run(() => connector.metrics())).resolves.toEqual({ status: 'unconfigured' });
    expect(store.find).toHaveBeenCalledWith(tx, 'tenant-a', 'where');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the tenant credentials only to the fixed endpoint and marks old data stale', async () => {
    store.find.mockResolvedValue({ id: 'one' });
    store.decrypt.mockReturnValue(credentials);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(metrics)));
    jest.setSystemTime(new Date('2026-12-26T12:06:00.000Z'));
    await expect(run(() => connector.metrics())).resolves.toEqual({ status: 'ok', stale: true, metrics });
    expect(fetch).toHaveBeenCalledWith('https://abcdefghijklmnopqrst.supabase.co/functions/v1/where-metrics', expect.objectContaining({
      headers: { 'x-where-metrics-secret': credentials.secret, accept: 'application/json' }, redirect: 'error',
    }));
    expect(store.find).toHaveBeenCalledWith(tx, 'tenant-a', 'where');
  });

  it('rejects invalid credentials, upstream errors and invalid data without exposing the secret', async () => {
    store.find.mockResolvedValue({ id: 'one' });
    store.decrypt.mockReturnValue({ ...credentials, projectRef: 'evil.example.com' });
    await expect(run(() => connector.metrics())).rejects.toThrow('credentials are unavailable');
    store.decrypt.mockReturnValue(credentials);
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...metrics, profiles: -1 })));
    await expect(run(() => connector.metrics())).rejects.toThrow('WHERE metrics are unavailable or invalid');
    await expect(run(() => connector.metrics())).rejects.toThrow('WHERE metrics are unavailable or invalid');
  });

  it('rejects oversized upstream responses', async () => {
    store.find.mockResolvedValue({ id: 'one' });
    store.decrypt.mockReturnValue(credentials);
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('x'.repeat(16_385)));
    await expect(run(() => connector.metrics())).rejects.toThrow('WHERE metrics are unavailable or invalid');
  });

  it('looks up each connection in the current tenant', async () => {
    store.find.mockImplementation((_tx, tenantId: string) => tenantId === 'tenant-a' ? { id: 'one' } : null);
    store.decrypt.mockReturnValue(credentials);
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(metrics)));
    await expect(run(() => connector.metrics())).resolves.toMatchObject({ status: 'ok' });
    await expect(requestContextStorage.run({ requestId: 'test-b', auth: { ...auth, tenantId: 'tenant-b' } }, () => connector.metrics()))
      .resolves.toEqual({ status: 'unconfigured' });
    expect(store.find).toHaveBeenLastCalledWith(tx, 'tenant-b', 'where');
  });

  it('validates and encrypts the connection under the selected tenant', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(metrics)));
    store.find.mockResolvedValue(null);
    tx.integrationConnection.create.mockResolvedValue({ id: 'one' });
    store.toConnectionDto.mockResolvedValue({ id: 'one' });
    await run(() => connector.connect('tenant-a', credentials));
    expect(store.lock).toHaveBeenCalledWith(tx, 'tenant-a', 'where');
    expect(store.assertWithinPlanLimit).toHaveBeenCalledWith(tx, 'tenant-a');
    expect(store.encrypt).toHaveBeenCalledWith(credentials);
    expect(tx.integrationConnection.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      tenantId: 'tenant-a', provider: 'where', credentialsEnc: 'encrypted', connectedById: 'user-a',
    }) }));
    await expect(run(() => connector.connect('tenant-a', { ...credentials, projectRef: 'evil.example.com' }))).rejects.toThrow();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('times out a stalled request', async () => {
    store.find.mockResolvedValue({ id: 'one' });
    store.decrypt.mockReturnValue(credentials);
    jest.spyOn(global, 'fetch').mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const result = run(() => connector.metrics());
    const assertion = expect(result).rejects.toThrow('WHERE metrics are unavailable or invalid');
    await jest.advanceTimersByTimeAsync(8_000);
    await assertion;
  });
});
