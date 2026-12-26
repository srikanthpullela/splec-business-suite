import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { INTEGRATION_PROVIDERS } from '@splec/shared';
import { CryptoService } from '../src/core/crypto/crypto.service';
import { Db } from '../src/core/db/db.service';
import { PrismaService } from '../src/core/db/prisma.service';
import { EventBus } from '../src/core/events/event-bus';
import { OutboxDispatcher } from '../src/core/events/outbox-dispatcher.service';
import { ensureComplimentaryPlans } from '../src/seed/complimentary-plans';
import { findSeedAdmin } from '../src/seed/seed-admin';
import { createTestApp, registerCompany, type TestCompany } from './helpers';

interface Received {
  headers: IncomingHttpHeaders;
  body: string;
}

/** Throwaway HTTP receiver on a random port. `status` controls the response code. */
function startReceiver() {
  const received: Received[] = [];
  const state = { status: 200 };
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.statusCode = state.status;
      res.end('ok');
    });
  });
  return new Promise<{ url: string; received: Received[]; state: typeof state; close: () => Promise<void> }>((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}/hook`, received, state, close: () => new Promise((r) => server.close(() => r())) });
    }),
  );
}

describe('Platform: integrations, webhooks, subscription, super admin (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany;
  let b: TestCompany;
  let receiver: Awaited<ReturnType<typeof startReceiver>>;

  const outbox = () => app.get(OutboxDispatcher);
  const db = () => app.get(Db);

  async function emit(tenantId: string, type: string, payload: Record<string, unknown>) {
    return db().tenant((tx) => tx.outboxEvent.create({ data: { tenantId, type, payload: payload as never } }), { tenantId });
  }

  async function until<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 15_000): Promise<T> {
    const start = Date.now();
    for (;;) {
      await outbox().drain();
      const v = await fn();
      if (v) return v;
      if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for condition');
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  beforeAll(async () => {
    app = await createTestApp();
    [a, b] = await Promise.all([registerCompany(app), registerCompany(app)]);
    receiver = await startReceiver();
  });

  afterAll(async () => {
    await receiver.close();
    await app.close();
  });

  describe('integrations', () => {
    it('catalog is honest: only implemented connectors are connectable, statuses per tenant', async () => {
      const res = await a.as('get', '/api/v1/integrations/catalog').expect(200);
      expect(res.body).toHaveLength(INTEGRATION_PROVIDERS.length);
      const connectable = res.body
        .filter((p: { availability: string }) => p.availability !== 'coming_soon')
        .map((p: { key: string }) => p.key)
        .sort();
      expect(connectable).toEqual(['github', 'jira', 'razorpay', 'webhooks', 'where']);
      const jira = res.body.find((p: { key: string }) => p.key === 'jira');
      expect(jira).toMatchObject({ availability: 'beta', connected: false, connectionCount: 0, lastError: null });
      const where = res.body.find((p: { key: string }) => p.key === 'where');
      expect(where).toMatchObject({ availability: 'beta', connected: false, connectionCount: 0, lastError: null });
      const slack = res.body.find((p: { key: string }) => p.key === 'slack');
      expect(slack).toMatchObject({ availability: 'coming_soon', connected: false });
    });

    it('connecting a coming-soon provider returns 400 NOT_AVAILABLE', async () => {
      const res = await a.as('post', '/api/v1/integrations/slack/connect').send({}).expect(400);
      expect(res.body.code).toBe('NOT_AVAILABLE');
      expect(res.body.message).toMatch(/coming soon/i);
      await a.as('post', '/api/v1/integrations/nope/connect').send({}).expect(404);
    });

    it('connecting webhooks points to endpoint configuration', async () => {
      const res = await a.as('post', '/api/v1/integrations/webhooks/connect').send({}).expect(200);
      expect(res.body).toMatchObject({ next: 'configure', url: '/integrations/webhooks' });
    });

    it('disconnect wipes a connection; other tenants cannot touch it; secrets never returned', async () => {
      const crypto = app.get(CryptoService);
      const conn = await db().tenant(
        (tx) => tx.integrationConnection.create({ data: { tenantId: a.tenantId, provider: 'jira', credentialsEnc: crypto.encrypt('token'), connectedById: null } }),
        { tenantId: a.tenantId },
      );
      const list = await a.as('get', '/api/v1/integrations/connections').expect(200);
      const row = list.body.find((c: { id: string }) => c.id === conn.id);
      expect(row).toMatchObject({ provider: 'jira', status: 'CONNECTED', synthetic: false });
      expect(JSON.stringify(list.body)).not.toMatch(/credentials|v1:/);

      await b.as('delete', `/api/v1/integrations/connections/${conn.id}`).expect(404);
      await a.as('delete', `/api/v1/integrations/connections/${conn.id}`).expect(204);
      const gone = await db().tenant((tx) => tx.integrationConnection.findUnique({ where: { id: conn.id } }), { tenantId: a.tenantId });
      expect(gone).toBeNull();
    });
  });

  describe('webhooks', () => {
    let endpointId: string;
    let secret: string;

    it('validates input', async () => {
      await a.as('post', '/api/v1/webhooks').send({ url: 'not a url', events: ['client.created'] }).expect(400);
      await a.as('post', '/api/v1/webhooks').send({ url: receiver.url, events: ['nope.event'] }).expect(400);
      await a.as('post', '/api/v1/webhooks').send({ url: receiver.url, events: [] }).expect(400);
      await a.as('post', '/api/v1/webhooks').send({ url: `https://example.com/${'x'.repeat(2050)}`, events: ['*'] }).expect(400);
    });

    it('creates an endpoint and returns the secret exactly once', async () => {
      const res = await a.as('post', '/api/v1/webhooks').send({ url: receiver.url, description: 'CI receiver', events: ['client.created'] }).expect(201);
      expect(res.body.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
      endpointId = res.body.id;
      secret = res.body.secret;
      const list = await a.as('get', '/api/v1/webhooks').expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).not.toHaveProperty('secret');
      expect(list.body[0]).not.toHaveProperty('secretEnc');
      expect(JSON.stringify(list.body)).not.toContain(secret);
      const stored = await db().tenant((tx) => tx.webhookEndpoint.findUnique({ where: { id: endpointId } }), { tenantId: a.tenantId });
      expect(stored!.secretEnc).not.toContain(secret);
    });

    it('updates an endpoint and normalises "*"', async () => {
      const res = await a.as('patch', `/api/v1/webhooks/${endpointId}`).send({ description: 'Updated', events: ['client.created', 'invoice.issued'] }).expect(200);
      expect(res.body).toMatchObject({ description: 'Updated', events: ['client.created', 'invoice.issued'], isActive: true });
      const all = await a.as('patch', `/api/v1/webhooks/${endpointId}`).send({ events: ['*', 'client.created'] }).expect(200);
      expect(all.body.events).toEqual(['*']);
      await a.as('patch', `/api/v1/webhooks/${endpointId}`).send({ events: ['client.created'] }).expect(200);
    });

    it('other tenants cannot see or modify the endpoint', async () => {
      const list = await b.as('get', '/api/v1/webhooks').expect(200);
      expect(list.body).toEqual([]);
      await b.as('patch', `/api/v1/webhooks/${endpointId}`).send({ isActive: false }).expect(404);
      await b.as('delete', `/api/v1/webhooks/${endpointId}`).expect(404);
      await b.as('post', `/api/v1/webhooks/${endpointId}/rotate-secret`).expect(404);
      await b.as('post', `/api/v1/webhooks/${endpointId}/test`).expect(404);
      await b.as('get', `/api/v1/webhooks/${endpointId}/deliveries`).expect(404);
    });

    it('delivers signed events once, idempotently', async () => {
      const before = receiver.received.length;
      const event = await emit(a.tenantId, 'client.created', { clientId: 'c-1', name: 'Acme' });
      const hit = await until(async () => receiver.received.slice(before).find((r) => r.headers['x-elqyra-delivery'] === event.id));

      expect(hit.headers['content-type']).toBe('application/json');
      expect(hit.headers['user-agent']).toBe('Elqyra-Webhooks/1.0');
      expect(hit.headers['x-elqyra-event']).toBe('client.created');
      const sig = String(hit.headers['x-elqyra-signature']);
      const [, t, v1] = sig.match(/^t=(\d+),v1=([0-9a-f]{64})$/)!;
      expect(createHmac('sha256', secret).update(`${t}.${hit.body}`).digest('hex')).toBe(v1);
      expect(Math.abs(Date.now() / 1000 - Number(t))).toBeLessThan(60);
      expect(JSON.parse(hit.body)).toMatchObject({ id: event.id, type: 'client.created', tenantId: a.tenantId, data: { clientId: 'c-1', name: 'Acme' } });

      const delivery = await until(() =>
        db().tenant((tx) => tx.webhookDelivery.findFirst({ where: { eventId: event.id, status: 'SUCCEEDED' } }), { tenantId: a.tenantId }),
      );
      expect(delivery).toMatchObject({ attempts: 1, responseCode: 200 });

      // Re-dispatching the same event (at-least-once delivery) must not send it again.
      await outbox().drain();
      await app.get(EventBus).dispatch({ id: event.id, type: 'client.created', tenantId: a.tenantId, occurredAt: event.createdAt.toISOString(), data: {} });
      expect(receiver.received.filter((r) => r.headers['x-elqyra-delivery'] === event.id)).toHaveLength(1);

      // Events the endpoint did not subscribe to are not delivered.
      const other = await emit(a.tenantId, 'task.created', { taskId: 't-1' });
      await until(() => db().system('test', (tx) => tx.outboxEvent.findFirst({ where: { id: other.id, status: 'PROCESSED' } })));
      expect(receiver.received.some((r) => r.headers['x-elqyra-delivery'] === other.id)).toBe(false);
    });

    it('records failed attempts and lets the outbox retry until success', async () => {
      receiver.state.status = 500;
      const event = await emit(a.tenantId, 'client.created', { clientId: 'c-2' });
      const failed = await until(() =>
        db().tenant((tx) => tx.webhookDelivery.findFirst({ where: { eventId: event.id, status: 'FAILED' } }), { tenantId: a.tenantId }),
      );
      expect(failed).toMatchObject({ attempts: 1, responseCode: 500 });
      expect(failed!.error).toMatch(/500/);
      const ob = await db().system('test', (tx) => tx.outboxEvent.findUnique({ where: { id: event.id } }));
      expect(ob!.status).toBe('PENDING');
      expect(ob!.lastError).toMatch(/webhooks/);

      receiver.state.status = 204;
      await db().system('test', (tx) => tx.outboxEvent.update({ where: { id: event.id }, data: { availableAt: new Date() } }));
      const ok = await until(() =>
        db().tenant((tx) => tx.webhookDelivery.findFirst({ where: { eventId: event.id, status: 'SUCCEEDED' } }), { tenantId: a.tenantId }),
      );
      expect(ok).toMatchObject({ attempts: 2, responseCode: 204, error: null });
      receiver.state.status = 200;
    });

    it('test endpoint sends a signed ping and logs it; deliveries are paginated newest first', async () => {
      const res = await a.as('post', `/api/v1/webhooks/${endpointId}/test`).expect(200);
      expect(res.body).toMatchObject({ status: 'SUCCEEDED', responseCode: 200, error: null });
      expect(typeof res.body.durationMs).toBe('number');
      const ping = receiver.received.at(-1)!;
      expect(ping.headers['x-elqyra-event']).toBe('webhook.ping');

      receiver.state.status = 500;
      const failed = await a.as('post', `/api/v1/webhooks/${endpointId}/test`).expect(200);
      expect(failed.body).toMatchObject({ status: 'FAILED', responseCode: 500 });
      receiver.state.status = 200;

      const page = await a.as('get', `/api/v1/webhooks/${endpointId}/deliveries?pageSize=2`).expect(200);
      expect(page.body.total).toBeGreaterThanOrEqual(4);
      expect(page.body.items).toHaveLength(2);
      expect(page.body.items[0]).toMatchObject({ eventType: 'webhook.ping', status: 'FAILED' });
      const list = await a.as('get', '/api/v1/webhooks').expect(200);
      expect(list.body[0].lastDelivery).toMatchObject({ status: 'FAILED', responseCode: 500 });
    });

    it('rotating the secret returns a new one once and signs with it', async () => {
      const res = await a.as('post', `/api/v1/webhooks/${endpointId}/rotate-secret`).expect(200);
      expect(res.body.secret).toMatch(/^whsec_/);
      expect(res.body.secret).not.toBe(secret);
      await a.as('post', `/api/v1/webhooks/${endpointId}/test`).expect(200);
      const ping = receiver.received.at(-1)!;
      const [, t, v1] = String(ping.headers['x-elqyra-signature']).match(/^t=(\d+),v1=(\w+)$/)!;
      expect(createHmac('sha256', res.body.secret).update(`${t}.${ping.body}`).digest('hex')).toBe(v1);
    });

    it('reports webhooks in catalog and connections', async () => {
      const cat = await a.as('get', '/api/v1/integrations/catalog').expect(200);
      expect(cat.body.find((p: { key: string }) => p.key === 'webhooks')).toMatchObject({ connected: true, connectionCount: 1 });
      const conns = await a.as('get', '/api/v1/integrations/connections').expect(200);
      expect(conns.body[0]).toMatchObject({ id: 'webhooks', provider: 'webhooks', synthetic: true, manageUrl: '/integrations/webhooks' });
      await a.as('delete', '/api/v1/integrations/connections/webhooks').expect(400);
    });

    it('deletes an endpoint', async () => {
      const tmp = await a.as('post', '/api/v1/webhooks').send({ url: receiver.url, events: ['*'] }).expect(201);
      await a.as('delete', `/api/v1/webhooks/${tmp.body.id}`).expect(204);
      await a.as('delete', `/api/v1/webhooks/${tmp.body.id}`).expect(404);
      const audit = await db().tenant((tx) => tx.auditLog.findMany({ where: { entityId: tmp.body.id } }), { tenantId: a.tenantId });
      expect(audit.map((x) => x.action).sort()).toEqual(['webhook.created', 'webhook.deleted']);
    });
  });

  describe('subscription', () => {
    it('lists public plans in order with string prices', async () => {
      const res = await a.as('get', '/api/v1/plans').expect(200);
      expect(res.body.map((p: { key: string }) => p.key).slice(0, 5)).toEqual(['free', 'starter', 'professional', 'business', 'enterprise']);
      expect(res.body[1]).toMatchObject({ priceMonthly: '999.00', limits: { employees: 10 } });
    });

    it('shows the trial subscription with usage', async () => {
      const c = await registerCompany(app);
      const res = await c.as('get', '/api/v1/subscription').expect(200);
      expect(res.body.status).toBe('TRIALING');
      expect(res.body.trialDaysLeft).toBeGreaterThan(0);
      expect(res.body.usage).toMatchObject({
        employees: { used: 1 },
        projects: { used: 0 },
        integrations: { used: 0 },
        storage: { used: 0, limit: 500 * 1024 * 1024, note: expect.stringContaining('This server allows 500 MB per company') },
      });
    });

    it('paid plans are honest: 402 PAYMENT_REQUIRED', async () => {
      for (const planKey of ['starter', 'enterprise']) {
        const res = await a.as('post', '/api/v1/subscription/change-plan').send({ planKey, billingCycle: 'YEARLY' }).expect(402);
        expect(res.body.code).toBe('PAYMENT_REQUIRED');
        expect(res.body.message).toMatch(/coming soon/);
      }
    });

    it('switching to free is blocked over the limits and works within them', async () => {
      const c = await registerCompany(app);
      const e1 = await c.as('post', '/api/v1/webhooks').send({ url: receiver.url, events: ['*'] }).expect(201);
      await c.as('post', '/api/v1/webhooks').send({ url: receiver.url, events: ['*'] }).expect(201);
      const blocked = await c.as('post', '/api/v1/subscription/change-plan').send({ planKey: 'free', billingCycle: 'MONTHLY' }).expect(409);
      expect(blocked.body.code).toBe('PLAN_LIMIT');
      expect(blocked.body.details.violations).toEqual([{ resource: 'integrations', used: 2, limit: 1 }]);

      await c.as('patch', `/api/v1/webhooks/${e1.body.id}`).send({ isActive: false }).expect(200);
      const ok = await c.as('post', '/api/v1/subscription/change-plan').send({ planKey: 'free', billingCycle: 'MONTHLY' }).expect(200);
      expect(ok.body).toMatchObject({ plan: { key: 'free' }, status: 'ACTIVE', trialEndsAt: null, usage: { integrations: { used: 1, limit: 1 } } });
      const me = await c.as('get', '/api/v1/auth/me').expect(200);
      expect(me.body.tenant.status).toBe('ACTIVE');
    });
  });

  describe('platform super admin', () => {
    let admin: TestCompany;
    let victim: TestCompany;

    beforeAll(async () => {
      [admin, victim] = await Promise.all([registerCompany(app), registerCompany(app)]);
      const user = await app.get(PrismaService).user.findUniqueOrThrow({ where: { email: admin.email } });
      await app.get(PrismaService).user.update({ where: { id: user.id }, data: { platformRole: 'SUPER_ADMIN' } });
    });

    it('normal owners get 403', async () => {
      for (const url of ['/api/v1/platform/overview', '/api/v1/platform/tenants', '/api/v1/platform/plans', '/api/v1/platform/audit-logs']) {
        await a.as('get', url).expect(403);
      }
      await a.as('patch', `/api/v1/platform/tenants/${a.tenantId}`).send({ status: 'ACTIVE' }).expect(403);
    });

    it('overview returns aggregates', async () => {
      const res = await admin.as('get', '/api/v1/platform/overview').expect(200);
      expect(res.body.tenants.total).toBeGreaterThanOrEqual(4);
      expect(res.body.newTenantsByMonth).toHaveLength(12);
      expect(res.body.newTenantsByMonth[11].count).toBeGreaterThanOrEqual(4);
      expect(res.body.mrrEstimate.label).toMatch(/Estimate/);
      expect(res.body.database).toMatchObject({ limit: 1024 * 1024 * 1024 });
      expect(res.body.database.used).toBeGreaterThan(res.body.database.files);
      expect(res.body.totalUsers).toBeGreaterThanOrEqual(4);
    });

    it('lists tenants with metadata only', async () => {
      const res = await admin.as('get', '/api/v1/platform/tenants?pageSize=100').expect(200);
      expect(res.body.total).toBeGreaterThanOrEqual(4);
      const me = await victim.as('get', '/api/v1/auth/me').expect(200);
      const filtered = await admin.as('get', `/api/v1/platform/tenants?q=${encodeURIComponent(me.body.tenant.slug)}`).expect(200);
      expect(filtered.body.items).toHaveLength(1);
      const row = filtered.body.items[0];
      expect(Object.keys(row).sort()).toEqual(
        ['billingCycle', 'createdAt', 'id', 'isDemo', 'memberCount', 'name', 'ownerEmail', 'plan', 'projectCount', 'slug', 'status', 'subscriptionStatus', 'trialEndsAt'].sort(),
      );
      expect(row).toMatchObject({ id: victim.tenantId, memberCount: 1, projectCount: 0, ownerEmail: victim.email, plan: { key: 'professional' }, subscriptionStatus: 'TRIALING' });
      const trial = await admin.as('get', '/api/v1/platform/tenants?status=TRIAL&planKey=professional&pageSize=5').expect(200);
      expect(trial.body.items.every((t: { status: string; plan: { key: string } }) => t.status === 'TRIAL' && t.plan.key === 'professional')).toBe(true);
    });

    it('suspending a tenant blocks its members; reactivation restores access; actions are audited', async () => {
      await victim.as('get', '/api/v1/webhooks').expect(200);
      const res = await admin.as('patch', `/api/v1/platform/tenants/${victim.tenantId}`).send({ status: 'SUSPENDED' }).expect(200);
      expect(res.body.status).toBe('SUSPENDED');
      const blocked = await victim.as('get', '/api/v1/webhooks').expect(403);
      expect(blocked.body.code).toBe('TENANT_SUSPENDED');

      const ext = await admin.as('patch', `/api/v1/platform/tenants/${victim.tenantId}`).send({ status: 'ACTIVE', extendTrialDays: 7 }).expect(200);
      expect(ext.body.status).toBe('ACTIVE');
      expect(new Date(ext.body.trialEndsAt).getTime()).toBeGreaterThan(Date.now() + 15 * 86_400_000);
      await victim.as('get', '/api/v1/webhooks').expect(200);

      const plan = await admin.as('patch', `/api/v1/platform/tenants/${victim.tenantId}`).send({ planKey: 'starter' }).expect(200);
      expect(plan.body).toMatchObject({ plan: { key: 'starter' }, subscriptionStatus: 'ACTIVE' });
      await admin.as('patch', `/api/v1/platform/tenants/${victim.tenantId}`).send({ planKey: 'nope' }).expect(400);
      await admin.as('patch', `/api/v1/platform/tenants/${victim.tenantId}`).send({}).expect(400);

      const logs = await admin.as('get', '/api/v1/platform/audit-logs?pageSize=100').expect(200);
      const mine = logs.body.items.filter((l: { targetId: string }) => l.targetId === victim.tenantId);
      expect(mine.length).toBeGreaterThanOrEqual(3);
      expect(mine[0].actor.email).toBe(admin.email);
    });

    it('lists and edits plans with validation', async () => {
      const res = await admin.as('get', '/api/v1/platform/plans').expect(200);
      const business = res.body.find((p: { key: string }) => p.key === 'business');
      const free = res.body.find((p: { key: string }) => p.key === 'free');
      await admin.as('patch', `/api/v1/platform/plans/${business.id}`).send({ priceMonthly: -5 }).expect(400);
      await admin.as('patch', `/api/v1/platform/plans/${business.id}`).send({ limits: { employees: 'x' } }).expect(400);
      await admin.as('patch', `/api/v1/platform/plans/${free.id}`).send({ priceMonthly: 100 }).expect(400);
      const upd = await admin
        .as('patch', `/api/v1/platform/plans/${business.id}`)
        .send({ highlights: [...business.highlights, 'Test highlight'], priceMonthly: business.priceMonthly })
        .expect(200);
      expect(upd.body.highlights).toContain('Test highlight');
      await admin.as('patch', `/api/v1/platform/plans/${business.id}`).send({ highlights: business.highlights }).expect(200);
    });
  });

  describe('complimentary plans (seed)', () => {
    it('gives operator and demo companies an open-ended plan once; other trials and hand-picked plans are left alone', async () => {
      const prisma = app.get(PrismaService);
      const suffix = randomUUID().slice(0, 8);
      const [operatorCo, demoCo, otherCo] = await Promise.all([
        registerCompany(app, `Operator ${suffix}`),
        registerCompany(app, `Demo ${suffix}`),
        registerCompany(app, `Other ${suffix}`),
      ]);
      await prisma.tenant.update({ where: { id: demoCo.tenantId }, data: { isDemo: true } });
      const operator = await prisma.user.findUniqueOrThrow({ where: { email: operatorCo.email } });
      const subscription = (tenantId: string) =>
        db().system('test', (tx) => tx.subscription.findUniqueOrThrow({ where: { tenantId }, include: { plan: true, tenant: true } }));

      const changed = await ensureComplimentaryPlans(db(), operator.id);
      expect(changed).toEqual(expect.arrayContaining([`Operator ${suffix}`, `Demo ${suffix}`]));
      expect(changed).not.toContain(`Other ${suffix}`);
      expect(await subscription(operatorCo.tenantId)).toMatchObject({
        plan: { key: 'enterprise' },
        status: 'ACTIVE',
        trialEndsAt: null,
        currentPeriodEnd: null,
        tenant: { status: 'ACTIVE' },
      });
      expect(await subscription(demoCo.tenantId)).toMatchObject({
        plan: { key: 'professional' },
        status: 'ACTIVE',
        trialEndsAt: null,
        currentPeriodEnd: null,
        tenant: { status: 'ACTIVE' },
      });
      expect(await subscription(otherCo.tenantId)).toMatchObject({ plan: { key: 'professional' }, status: 'TRIALING', tenant: { status: 'TRIAL' } });
      const audit = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'tenant.updated', targetId: operatorCo.tenantId } });
      expect(audit.data).toMatchObject({ reason: 'Complimentary plan (seed)', changes: { plan: { from: 'professional', to: 'enterprise' } } });

      // A plan picked by hand (still ACTIVE) is never overwritten.
      const starter = await prisma.plan.findUniqueOrThrow({ where: { key: 'starter' } });
      await db().system('test', (tx) => tx.subscription.update({ where: { tenantId: operatorCo.tenantId }, data: { planId: starter.id } }));
      const again = await ensureComplimentaryPlans(db(), operator.id);
      expect(again).not.toContain(`Operator ${suffix}`);
      expect(again).not.toContain(`Demo ${suffix}`);
      expect(await subscription(operatorCo.tenantId)).toMatchObject({ plan: { key: 'starter' }, status: 'ACTIVE', trialEndsAt: null });
    });
  });

  describe('seed platform admin lookup', () => {
    it('finds the admin by SEED_ADMIN_EMAIL, else reuses the oldest platform admin instead of creating another', async () => {
      const prisma = app.get(PrismaService);
      const co = await registerCompany(app);
      const promoted = await prisma.user.update({ where: { email: co.email }, data: { platformRole: 'SUPER_ADMIN' } });
      const oldest = await prisma.user.findFirstOrThrow({ where: { platformRole: 'SUPER_ADMIN' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });

      expect(await findSeedAdmin(prisma, co.email)).toEqual({ admin: expect.objectContaining({ id: promoted.id }), fallback: false });
      // The admin's email changed in the database, or SEED_ADMIN_EMAIL changed: no second admin.
      const renamed = await findSeedAdmin(prisma, `admin+${randomUUID().slice(0, 8)}@example.com`);
      expect(renamed).toEqual({ admin: expect.objectContaining({ id: oldest.id, platformRole: 'SUPER_ADMIN' }), fallback: true });
    });
  });
});
