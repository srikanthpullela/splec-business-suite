import 'reflect-metadata';
import { REQUIRED_PERMISSIONS } from '../../../core/auth/auth.decorators';
import { requestContextStorage, type AuthContext } from '../../../core/context/request-context';
import type { Db } from '../../../core/db/db.service';
import type { AuditService } from '../../../core/audit/audit.service';
import type { ConnectionStore } from '../connection-store';
import { WhereConnector, WhereController } from './where';

const credentials = { projectRef: 'abcdefghijklmnopqrst', secret: 'a'.repeat(64) };
const metrics = { version: 1, generated_at: '2026-12-26T12:00:00.000Z', profiles: 5, active_trips: 2, active_trip_memberships: 3, active_trip_members: 2 };
const memberSecret = 'b'.repeat(64);
const cursor = '018f47a2-1234-7123-8123-123456789abc';
const members = { version: 1, generated_at: metrics.generated_at, members: [{ id: cursor, display_name: null, sign_in_methods: ['google'], last_sign_in_at: null, current_activity: 'unknown' }], next_cursor: null };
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
  const audit = { record: jest.fn() };
  const connector = new WhereConnector(db as unknown as Db, store as unknown as ConnectionStore, audit as unknown as AuditService);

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

  it('requires an owner even for platform admins, before any database or upstream access', async () => {
    const nonOwner = { ...auth, isOwner: false, isPlatformAdmin: true };
    const actions: Array<() => Promise<unknown>> = [() => connector.memberStatus(), () => connector.configureMembers({ secret: memberSecret }), () => connector.members({})];
    for (const action of actions) {
      await expect(requestContextStorage.run({ requestId: 'test', auth: nonOwner }, action)).rejects.toThrow('Only a company owner');
    }
    expect(store.find).not.toHaveBeenCalled();
  });

  it('sets tenant-scoped member credentials only after validation with a distinct secret', async () => {
    const row = { id: 'one', credentialsEnc: 'old' };
    store.find.mockResolvedValue(row);
    store.decrypt.mockReturnValue(credentials);
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(members)));
    await expect(run(() => connector.configureMembers({ secret: credentials.secret }))).rejects.toThrow('separate');
    await run(() => connector.configureMembers({ secret: memberSecret }));
    expect(store.lock).toHaveBeenCalledWith(tx, 'tenant-a', 'where');
    expect(store.encrypt).toHaveBeenCalledWith({ ...credentials, memberSecret });
    expect(audit.record).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'where.members_configured', anonymous: true }));
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(memberSecret);
  });

  it('preserves member credentials only for the same project and requires distinct replacement secrets', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify(metrics)));
    store.find.mockResolvedValue({ id: 'one', credentialsEnc: 'old' });
    store.decrypt.mockReturnValue({ ...credentials, memberSecret });
    tx.integrationConnection.update.mockResolvedValue({ id: 'one' });
    store.toConnectionDto.mockResolvedValue({ id: 'one' });
    await run(() => connector.connect('tenant-a', { ...credentials, secret: 'c'.repeat(64) }));
    expect(store.encrypt).toHaveBeenLastCalledWith({ ...credentials, secret: 'c'.repeat(64), memberSecret });
    await run(() => connector.connect('tenant-a', { ...credentials, projectRef: 'zyxwvutsrqponmlkjihg' }));
    expect(store.encrypt).toHaveBeenLastCalledWith({ ...credentials, projectRef: 'zyxwvutsrqponmlkjihg' });
    await expect(run(() => connector.connect('tenant-a', { ...credentials, secret: memberSecret }))).rejects.toThrow('separate');
  });

  it('fetches a page only for the current tenant and audits without member data', async () => {
    const row = { id: 'one', credentialsEnc: 'old' };
    store.find.mockImplementation((_tx, tenantId: string) => tenantId === 'tenant-a' ? row : null);
    store.decrypt.mockReturnValue({ ...credentials, memberSecret });
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(members)));
    await expect(run(() => connector.members({ after: cursor }))).resolves.toEqual(members);
    expect(fetch).toHaveBeenCalledWith(`https://abcdefghijklmnopqrst.supabase.co/functions/v1/where-members?after=${cursor}`, expect.objectContaining({
      headers: { 'x-where-members-secret': memberSecret, accept: 'application/json' }, redirect: 'error',
    }));
    expect(audit.record).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'where.members_viewed', anonymous: true }));
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(cursor);
    await expect(requestContextStorage.run({ requestId: 'test', auth: { ...auth, tenantId: 'tenant-b' } }, () => connector.members({}))).rejects.toThrow('Connect WHERE first');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('accepts an explicitly reported recently active state without inferring it from sign-in time', async () => {
    store.find.mockResolvedValue({ id: 'one', credentialsEnc: 'old' });
    store.decrypt.mockReturnValue({ ...credentials, memberSecret });
    const recent = { ...members, members: [{ ...members.members[0], current_activity: 'recently_active' }] };
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(recent)));
    await expect(run(() => connector.members({}))).resolves.toEqual(recent);
  });

  it('rejects invalid cursors, invalid or oversized pages, and upstream errors without leaking response data', async () => {
    store.find.mockResolvedValue({ id: 'one', credentialsEnc: 'old' });
    store.decrypt.mockReturnValue({ ...credentials, memberSecret });
    const fetch = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...members, members: [{ ...members.members[0], current_activity: 'online' }] })))
      .mockResolvedValueOnce(new Response('x'.repeat(262_145)))
      .mockResolvedValueOnce(new Response(memberSecret, { status: 503 }));
    await expect(run(() => connector.members({ after: 'bad' }))).rejects.toThrow();
    for (let i = 0; i < 3; i++) {
      await expect(run(() => connector.members({}))).rejects.toThrow('WHERE members are unavailable or invalid');
    }
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('discards a page if the connection changes while it is being fetched', async () => {
    store.find.mockResolvedValueOnce({ id: 'one', credentialsEnc: 'old' }).mockResolvedValueOnce({ id: 'one', credentialsEnc: 'new' });
    store.decrypt.mockReturnValue({ ...credentials, memberSecret });
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(members)));
    await expect(run(() => connector.members({}))).rejects.toThrow('connection changed');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('enforces member endpoint permission metadata without altering aggregate permissions', () => {
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS, WhereController.prototype.memberStatus)).toEqual(['integrations.view']);
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS, WhereController.prototype.configureMembers)).toEqual(['integrations.manage']);
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS, WhereController.prototype.members)).toEqual(['dashboard.view', 'integrations.view']);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', WhereController.prototype.configureMembers)).toBe(5);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', WhereController.prototype.members)).toBe(20);
  });
});
