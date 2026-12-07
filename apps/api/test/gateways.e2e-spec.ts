import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { CryptoService } from '../src/core/crypto/crypto.service';
import { Db } from '../src/core/db/db.service';
import { createTestApp, registerCompany, type TestCompany } from './helpers';

// ─────────────── In-memory Razorpay (only https://api.razorpay.com is intercepted) ───────────────

const rand = (n = 14) => randomBytes(n).toString('base64url').replace(/[-_]/g, 'x').slice(0, n);
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface FakePayment {
  id: string;
  entity: 'payment';
  amount: number;
  currency: string;
  status: string;
  order_id: string;
  method: string;
  captured: boolean;
  email: string;
  contact: string;
  error_code: string | null;
  error_description: string | null;
  created_at: number;
}

class FakeRazorpay {
  readonly accounts = new Map<string, string>();
  readonly orders = new Map<
    string,
    {
      id: string;
      amount: number;
      currency: string;
      receipt: string;
      notes: Record<string, string>;
      keyId: string;
    }
  >();
  readonly payments = new Map<string, FakePayment>();
  readonly calls: { method: string; path: string; keyId: string }[] = [];

  handle(url: URL, init?: RequestInit): Response {
    const method = (init?.method ?? 'GET').toUpperCase();
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const [keyId = '', keySecret] = Buffer.from(auth.replace(/^Basic /, ''), 'base64')
      .toString()
      .split(':');
    this.calls.push({ method, path: `${url.pathname}${url.search}`, keyId });
    if (!this.accounts.has(keyId) || this.accounts.get(keyId) !== keySecret) {
      return json(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' } });
    }
    const path = url.pathname.replace(/^\/v1/, '');
    if (method === 'GET' && path === '/orders')
      return json(200, { entity: 'collection', count: 0, items: [] });
    if (method === 'POST' && path === '/orders') {
      const body = JSON.parse(String(init?.body)) as {
        amount: number;
        currency: string;
        receipt: string;
        notes: Record<string, string>;
      };
      const order = { id: `order_${rand()}`, ...body, keyId };
      this.orders.set(order.id, order);
      return json(200, {
        id: order.id,
        entity: 'order',
        amount: body.amount,
        amount_paid: 0,
        amount_due: body.amount,
        currency: body.currency,
        receipt: body.receipt,
        status: 'created',
        notes: body.notes,
        created_at: 1,
      });
    }
    const pay = /^\/payments\/([^/]+)$/.exec(path);
    if (method === 'GET' && pay) {
      const p = this.payments.get(decodeURIComponent(pay[1]));
      return p
        ? json(200, p)
        : json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } });
    }
    const orderPayments = /^\/orders\/([^/]+)\/payments$/.exec(path);
    if (method === 'GET' && orderPayments) {
      const items = [...this.payments.values()].filter(
        (p) => p.order_id === decodeURIComponent(orderPayments[1]),
      );
      return json(200, { entity: 'collection', count: items.length, items });
    }
    return json(404, { error: { code: 'NOT_FOUND', description: 'Not found' } });
  }

  /** The customer completes Checkout for `orderId`. */
  pay(
    orderId: string,
    status: 'captured' | 'authorized' | 'failed' = 'captured',
    method = 'upi',
  ): FakePayment {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`Unknown order ${orderId}`);
    const p: FakePayment = {
      id: `pay_${rand()}`,
      entity: 'payment',
      amount: order.amount,
      currency: order.currency,
      status,
      order_id: orderId,
      method,
      captured: status === 'captured',
      email: 'client@example.com',
      contact: '+919999999999',
      error_code: status === 'failed' ? 'BAD_REQUEST_ERROR' : null,
      error_description: status === 'failed' ? 'Payment declined by the bank' : null,
      created_at: Math.floor(Date.now() / 1000),
    };
    this.payments.set(p.id, p);
    return p;
  }
}

const paise = (amount: string) => Number(amount.replace('.', ''));
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest('hex');
const event = (type: string, p: FakePayment) => ({
  entity: 'event',
  account_id: 'acc_TestAccount01',
  event: type,
  contains: type === 'order.paid' ? ['payment', 'order'] : ['payment'],
  payload: {
    payment: { entity: p },
    ...(type === 'order.paid'
      ? { order: { entity: { id: p.order_id, entity: 'order', status: 'paid' } } }
      : {}),
  },
  created_at: Math.floor(Date.now() / 1000),
});

describe('Payment gateways: Razorpay (e2e)', () => {
  let app: NestExpressApplication;
  let db: Db;
  let crypto: CryptoService;
  let a: TestCompany;
  let b: TestCompany;
  let employee: TestCompany;
  let salesMgr: TestCompany;
  let financeMgr: TestCompany;
  let fetchSpy: jest.SpyInstance;
  const fake = new FakeRazorpay();
  const realFetch = global.fetch;

  const A = { keyId: `rzp_test_${rand()}`, keySecret: rand(24), webhookSecret: `whsec_${rand(24)}` };
  const A_LIVE = { keyId: `rzp_live_${rand()}`, keySecret: rand(24), webhookSecret: `whsec_${rand(24)}` };
  const B = { keyId: `rzp_test_${rand()}`, keySecret: rand(24), webhookSecret: `whsec_${rand(24)}` };
  const ids: Record<string, string> = {};
  let connectionId: string;

  const server = () => app.getHttpServer();
  const pub = (method: 'get' | 'post', token: string, suffix = '') =>
    request(server())[method](`/api/v1/public/pay/${token}${suffix}`);
  const tokenOf = (url: string) => url.split('/pay/')[1]!;
  const inTenant = <T>(co: TestCompany, fn: Parameters<Db['tenant']>[0]) =>
    db.tenant(fn, { tenantId: co.tenantId }) as Promise<T>;

  function webhook(
    connId: string,
    body: unknown,
    opts: { secret?: string; eventId?: string; signature?: string | null } = {},
  ) {
    const raw = JSON.stringify(body);
    const req = request(server())
      .post(`/api/v1/webhooks/razorpay/${connId}`)
      .set('Content-Type', 'application/json');
    if (opts.eventId !== undefined) req.set('X-Razorpay-Event-Id', opts.eventId);
    if (opts.signature !== null)
      req.set('X-Razorpay-Signature', opts.signature ?? sign(opts.secret ?? A.webhookSecret, raw));
    return req.send(raw);
  }

  function verifyBody(orderId: string, paymentId: string, secret = A.keySecret) {
    return {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: sign(secret, `${orderId}|${paymentId}`),
    };
  }

  /** Adds a user to company A with a system role (same approach as the finance suite). */
  async function memberOfA(roleKey: string): Promise<TestCompany> {
    const other = await registerCompany(app);
    const me = await other.as('get', '/api/v1/auth/me').expect(200);
    const membershipId = await db.tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: a.tenantId, key: roleKey } });
        return (
          await tx.membership.create({
            data: { tenantId: a.tenantId, userId: me.body.user.id, roleId: role.id },
          })
        ).id;
      },
      { tenantId: a.tenantId },
    );
    const sw = await other
      .as('post', '/api/v1/auth/switch-tenant')
      .send({ tenantId: a.tenantId })
      .expect(200);
    const token = sw.body.accessToken as string;
    return {
      ...other,
      token,
      tenantId: a.tenantId,
      membershipId,
      as: (m, url) => request(server())[m](url).set('Authorization', `Bearer ${token}`),
    };
  }

  async function issuedInvoice(co: TestCompany, clientId: string, unitPrice: number | string) {
    const draft = await co
      .as('post', '/api/v1/invoices')
      .send({ clientId, items: [{ description: 'Development work', quantity: 1, unitPrice, taxRate: 18 }] })
      .expect(201);
    const issued = await co.as('post', `/api/v1/invoices/${draft.body.id}/issue`).expect(200);
    return issued.body as { id: string; number: string; balanceDue: string; total: string; status: string };
  }

  async function payLink(co: TestCompany, invoiceId: string) {
    const res = await co.as('post', `/api/v1/invoices/${invoiceId}/pay-link`).expect(201);
    return tokenOf(res.body.url);
  }

  const gatewayPayments = (co: TestCompany, invoiceId?: string) =>
    inTenant<{ id: string; gatewayPaymentId: string | null; receiptNumber: string | null }[]>(co, (tx) =>
      tx.payment.findMany({
        where: { tenantId: co.tenantId, gateway: 'RAZORPAY', ...(invoiceId ? { invoiceId } : {}) },
      }),
    );

  beforeAll(async () => {
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        if (url.origin === 'https://api.razorpay.com') return fake.handle(url, init);
        return realFetch(input, init);
      });
    app = await createTestApp();
    db = app.get(Db);
    crypto = app.get(CryptoService);
    a = await registerCompany(app, `Pay Co ${rand(6)}`);
    b = await registerCompany(app);
    await db.tenant(
      async (tx) => {
        await tx.companyProfile.update({
          where: { tenantId: a.tenantId },
          data: { email: 'billing@payco.example', brandColor: '#4326c9', stateCode: '36' },
        });
        ids.client = (
          await tx.client.create({
            data: {
              tenantId: a.tenantId,
              name: 'Acme Client',
              email: 'ap@acme.example',
              phone: '+919876543210',
              stateCode: '36',
            },
          })
        ).id;
      },
      { tenantId: a.tenantId },
    );
    ids.clientB = await db.tenant(
      async (tx) =>
        (await tx.client.create({ data: { tenantId: b.tenantId, name: 'B Client', stateCode: '29' } })).id,
      { tenantId: b.tenantId },
    );
    employee = await memberOfA('employee');
    salesMgr = await memberOfA('sales_manager');
    financeMgr = await memberOfA('finance_manager');
  });

  afterAll(async () => {
    fetchSpy.mockRestore();
    await app.close();
  });

  describe('connection', () => {
    it('rejects invalid keys and malformed input without storing anything', async () => {
      const bad = await a
        .as('post', '/api/v1/integrations/razorpay/connect')
        .send({ keyId: 'rzp_test_WrongKey123', keySecret: 'not-the-secret', webhookSecret: A.webhookSecret })
        .expect(400);
      expect(bad.body.code).toBe('INVALID_CREDENTIALS');
      expect(fake.calls.at(-1)).toMatchObject({
        method: 'GET',
        path: '/v1/orders?count=1',
        keyId: 'rzp_test_WrongKey123',
      });

      const missing = await a
        .as('post', '/api/v1/integrations/razorpay/connect')
        .send({ keyId: A.keyId, keySecret: A.keySecret })
        .expect(400);
      expect(missing.body.code).toBe('VALIDATION_ERROR');
      expect(missing.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'webhookSecret' })]),
      );
      await a
        .as('post', '/api/v1/integrations/razorpay/connect')
        .send({ keyId: 'key_123', keySecret: A.keySecret, webhookSecret: A.webhookSecret })
        .expect(400);

      const status = await a.as('get', '/api/v1/gateways/razorpay').expect(200);
      expect(status.body).toMatchObject({
        connected: false,
        connection: null,
        webhookEvents: ['payment.captured', 'order.paid', 'payment.failed'],
      });
      const rows = await inTenant<unknown[]>(a, (tx) =>
        tx.integrationConnection.findMany({ where: { tenantId: a.tenantId, provider: 'razorpay' } }),
      );
      expect(rows).toHaveLength(0);
    });

    it('connects with valid test keys; secrets are encrypted at rest and never returned', async () => {
      fake.accounts.set(A.keyId, A.keySecret);
      fake.accounts.set(A_LIVE.keyId, A_LIVE.keySecret);
      const res = await a.as('post', '/api/v1/integrations/razorpay/connect').send(A).expect(200);
      connectionId = res.body.connection.id;
      expect(res.body).toMatchObject({
        provider: 'razorpay',
        next: 'connected',
        mode: 'test',
        webhookUrl: `http://localhost:5173/api/v1/webhooks/razorpay/${connectionId}`,
        webhookEvents: ['payment.captured', 'order.paid', 'payment.failed'],
        connection: { provider: 'razorpay', status: 'CONNECTED' },
      });
      expect(res.body.message).toContain(res.body.webhookUrl);

      const status = await a.as('get', '/api/v1/gateways/razorpay').expect(200);
      expect(status.body).toMatchObject({
        connected: true,
        connection: {
          id: connectionId,
          status: 'CONNECTED',
          mode: 'test',
          keyIdMasked: `rzp_test_••••${A.keyId.slice(-4)}`,
          webhookUrl: res.body.webhookUrl,
        },
        lastWebhook: null,
        stats: { ordersAwaitingPayment: 0, paymentsRecorded: 0, webhooksReceived: 0, webhooksRejected: 0 },
      });
      const conns = await a.as('get', '/api/v1/integrations/connections').expect(200);
      expect(conns.body.find((c: { provider: string }) => c.provider === 'razorpay')).toMatchObject({
        id: connectionId,
        status: 'CONNECTED',
      });
      const catalog = await a.as('get', '/api/v1/integrations/catalog').expect(200);
      expect(catalog.body.find((p: { key: string }) => p.key === 'razorpay')).toMatchObject({
        availability: 'beta',
        connected: true,
      });
      for (const body of [res.body, status.body, conns.body]) {
        const s = JSON.stringify(body);
        expect(s).not.toContain(A.keySecret);
        expect(s).not.toContain(A.webhookSecret);
        expect(s).not.toContain('v1:');
      }
      expect(JSON.stringify(status.body)).not.toContain(A.keyId);

      const row = await inTenant<{ credentialsEnc: string; config: unknown }>(a, (tx) =>
        tx.integrationConnection.findUniqueOrThrow({ where: { id: connectionId } }),
      );
      expect(row.config).toEqual({ keyId: A.keyId, mode: 'test' });
      expect(row.credentialsEnc).toMatch(/^v1:/);
      expect(row.credentialsEnc).not.toContain(A.keySecret);
      expect(JSON.parse(crypto.decrypt(row.credentialsEnc))).toEqual({
        keySecret: A.keySecret,
        webhookSecret: A.webhookSecret,
      });
      const audit = await inTenant<{ action: string }[]>(a, (tx) =>
        tx.auditLog.findMany({ where: { tenantId: a.tenantId, entityId: connectionId } }),
      );
      expect(audit.map((x) => x.action)).toContain('integration.connected');
    });

    it('reconnecting replaces the keys in place — still one connection and the same webhook URL', async () => {
      const live = await a.as('post', '/api/v1/integrations/razorpay/connect').send(A_LIVE).expect(200);
      expect(live.body).toMatchObject({ mode: 'live', connection: { id: connectionId } });
      expect((await a.as('get', '/api/v1/gateways/razorpay').expect(200)).body.connection).toMatchObject({
        mode: 'live',
        keyIdMasked: `rzp_live_••••${A_LIVE.keyId.slice(-4)}`,
      });
      const back = await a.as('post', '/api/v1/integrations/razorpay/connect').send(A).expect(200);
      expect(back.body).toMatchObject({ mode: 'test', connection: { id: connectionId } });
      const rows = await inTenant<unknown[]>(a, (tx) =>
        tx.integrationConnection.findMany({ where: { tenantId: a.tenantId, provider: 'razorpay' } }),
      );
      expect(rows).toHaveLength(1);
      const updates = await inTenant<{ summary: string }[]>(a, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId: a.tenantId, action: 'integration.updated', entityId: connectionId },
        }),
      );
      expect(updates).toHaveLength(2);
      expect(JSON.stringify(updates)).not.toContain(A_LIVE.keySecret);
    });
  });

  describe('pay links and checkout', () => {
    it('creates pay links only for payable invoices and stores only a hash of the token', async () => {
      const draft = await a
        .as('post', '/api/v1/invoices')
        .send({ clientId: ids.client, items: [{ description: 'Draft', quantity: 1, unitPrice: 100 }] })
        .expect(201);
      expect((await a.as('post', `/api/v1/invoices/${draft.body.id}/pay-link`).expect(409)).body.code).toBe(
        'INVOICE_NOT_PAYABLE',
      );

      const inv = await issuedInvoice(a, ids.client, 10000); // 11800.00 incl. GST
      ids.inv1 = inv.id;
      ids.inv1Number = inv.number;
      const res = await a.as('post', `/api/v1/invoices/${inv.id}/pay-link`).expect(201);
      expect(res.body.url).toMatch(/^http:\/\/localhost:5173\/pay\/[A-Za-z0-9_-]{43}$/);
      expect(res.body.online).toEqual({ provider: 'razorpay', mode: 'test' });
      const days = (new Date(res.body.expiresAt).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(89);
      expect(days).toBeLessThanOrEqual(90);
      ids.token1 = tokenOf(res.body.url);

      const links = await inTenant<{ tokenHash: string }[]>(a, (tx) =>
        tx.shareLink.findMany({ where: { tenantId: a.tenantId, entityId: inv.id } }),
      );
      expect(links).toHaveLength(1);
      expect(links[0]!.tokenHash).toBe(sha256(ids.token1));
      expect(JSON.stringify(links)).not.toContain(ids.token1);
      const audit = await inTenant<{ action: string }[]>(a, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId: a.tenantId, action: 'pay_link.created', entityId: inv.id },
        }),
      );
      expect(audit).toHaveLength(1);
    });

    it('serves the public pay page without auth and without secrets', async () => {
      const res = await pub('get', ids.token1).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        company: { email: 'billing@payco.example', brandColor: '#4326c9' },
        invoice: {
          number: ids.inv1Number,
          status: 'ISSUED',
          currency: 'INR',
          total: '11800.00',
          amountPaid: '0.00',
          balanceDue: '11800.00',
          itemCount: 1,
        },
        client: { name: 'Acme Client' },
        payable: true,
        online: { provider: 'razorpay', keyId: A.keyId, mode: 'test' },
        onlineUnavailableReason: null,
      });
      expect(res.body.company.name).toMatch(/^Pay Co /);
      expect(res.body.invoice.items[0]).toMatchObject({ description: 'Development work', total: '11800.00' });
      const s = JSON.stringify(res.body);
      for (const secret of [A.keySecret, A.webhookSecret, a.tenantId, 'ap@acme.example'])
        expect(s).not.toContain(secret);
      const link = await inTenant<{ viewCount: number; lastViewedAt: Date | null }>(a, (tx) =>
        tx.shareLink.findFirstOrThrow({ where: { tokenHash: sha256(ids.token1) } }),
      );
      expect(link.viewCount).toBe(1);
      expect(link.lastViewedAt).not.toBeNull();

      expect((await pub('get', 'A'.repeat(43)).expect(404)).body.code).toBe('PAY_LINK_INVALID');
      await pub('get', 'short').expect(404);
    });

    it('creates a Razorpay order for the exact balance in paise and reuses it for 15 minutes', async () => {
      const res = await pub('post', ids.token1, '/order').expect(200);
      expect(res.body).toMatchObject({
        keyId: A.keyId,
        amount: 1180000,
        currency: 'INR',
        description: `Invoice ${ids.inv1Number}`,
        themeColor: '#4326c9',
        prefill: { name: 'Acme Client', email: 'ap@acme.example', contact: '+919876543210' },
      });
      expect(JSON.stringify(res.body)).not.toContain(A.keySecret);
      ids.order1 = res.body.orderId;
      expect(fake.orders.get(ids.order1)).toMatchObject({
        amount: 1180000,
        currency: 'INR',
        receipt: ids.inv1Number,
        notes: { tenantId: a.tenantId, invoiceId: ids.inv1 },
        keyId: A.keyId,
      });
      const po = await inTenant<{ status: string; amount: { toString(): string } }>(a, (tx) =>
        tx.paymentOrder.findFirstOrThrow({ where: { tenantId: a.tenantId, gatewayOrderId: ids.order1 } }),
      );
      expect(po.status).toBe('CREATED');
      expect(po.amount.toString()).toBe('11800');

      const ordersBefore = fake.orders.size;
      const again = await pub('post', ids.token1, '/order').expect(200);
      expect(again.body.orderId).toBe(ids.order1);
      expect(fake.orders.size).toBe(ordersBefore);
    });

    it('rejects tampered signatures without recording anything', async () => {
      const p = fake.pay(ids.order1);
      ids.pay1 = p.id;
      const forged = {
        ...verifyBody(ids.order1, p.id),
        razorpay_signature: sign(A.keySecret, `${ids.order1}|pay_SomethingElse1`),
      };
      expect((await pub('post', ids.token1, '/verify').send(forged).expect(400)).body.code).toBe(
        'INVALID_SIGNATURE',
      );
      const wrongKey = verifyBody(ids.order1, p.id, 'not-the-key-secret');
      expect((await pub('post', ids.token1, '/verify').send(wrongKey).expect(400)).body.code).toBe(
        'INVALID_SIGNATURE',
      );
      await pub('post', ids.token1, '/verify')
        .send({ ...verifyBody(ids.order1, p.id), razorpay_signature: 'zz' })
        .expect(400);
      expect(await gatewayPayments(a)).toHaveLength(0);
      expect((await a.as('get', `/api/v1/invoices/${ids.inv1}`).expect(200)).body).toMatchObject({
        status: 'ISSUED',
        balanceDue: '11800.00',
      });
    });

    it('verifies a genuine payment with Razorpay, records it once and marks the invoice paid', async () => {
      const res = await pub('post', ids.token1, '/verify').send(verifyBody(ids.order1, ids.pay1)).expect(200);
      expect(res.body).toMatchObject({
        status: 'paid',
        amount: '11800.00',
        currency: 'INR',
        gatewayPaymentId: ids.pay1,
      });
      expect(res.body.receiptNumber).toMatch(/^RCPT-\d{5}$/);
      ids.receipt1 = res.body.receiptNumber;
      expect(fake.calls.some((c) => c.path === `/v1/payments/${ids.pay1}`)).toBe(true);

      const inv = await a.as('get', `/api/v1/invoices/${ids.inv1}`).expect(200);
      expect(inv.body).toMatchObject({ status: 'PAID', amountPaid: '11800.00', balanceDue: '0.00' });
      expect(inv.body.payments).toHaveLength(1);
      expect(inv.body.payments[0]).toMatchObject({
        gateway: 'RAZORPAY',
        method: 'UPI',
        status: 'SUCCEEDED',
        reference: ids.pay1,
        receiptNumber: ids.receipt1,
        amount: '11800.00',
      });
      const po = await inTenant<{ status: string; paymentId: string | null; paidAt: Date | null }>(a, (tx) =>
        tx.paymentOrder.findFirstOrThrow({ where: { gatewayOrderId: ids.order1 } }),
      );
      expect(po).toMatchObject({ status: 'PAID', paymentId: inv.body.payments[0].id });
      expect(po.paidAt).not.toBeNull();
      const events = await inTenant<{ payload: unknown }[]>(a, (tx) =>
        tx.outboxEvent.findMany({ where: { tenantId: a.tenantId, type: 'payment.received' } }),
      );
      expect(events).toHaveLength(1);
      expect(events[0]!.payload).toMatchObject({
        invoiceId: ids.inv1,
        amount: '11800.00',
        gateway: 'RAZORPAY',
      });
      const audit = await inTenant<{ action: string; changes: unknown }[]>(a, (tx) =>
        tx.auditLog.findMany({ where: { tenantId: a.tenantId, action: 'payment.recorded' } }),
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]!.changes).toMatchObject({
        gateway: 'RAZORPAY',
        gatewayPaymentId: ids.pay1,
        invoiceStatus: { from: 'ISSUED', to: 'PAID' },
      });

      // Repeat calls (double click, page refresh) return the same result and record nothing new.
      const again = await pub('post', ids.token1, '/verify')
        .send(verifyBody(ids.order1, ids.pay1))
        .expect(200);
      expect(again.body).toMatchObject({ status: 'paid', receiptNumber: ids.receipt1 });
      expect(await gatewayPayments(a)).toHaveLength(1);

      const page = await pub('get', ids.token1).expect(200);
      expect(page.body).toMatchObject({
        payable: false,
        online: null,
        invoice: { status: 'PAID', balanceDue: '0.00' },
      });
      expect((await pub('post', ids.token1, '/order').expect(409)).body.code).toBe('INVOICE_NOT_PAYABLE');
    });
  });

  describe('webhooks', () => {
    it('a signed webhook for an already-recorded payment is a no-op; duplicate event ids are ignored', async () => {
      const p = fake.payments.get(ids.pay1)!;
      const first = await webhook(connectionId, event('payment.captured', p), {
        eventId: 'evt_dup_0001',
      }).expect(200);
      expect(first.body).toEqual({ received: true, status: 'PROCESSED' });
      const dup = await webhook(connectionId, event('payment.captured', p), {
        eventId: 'evt_dup_0001',
      }).expect(200);
      expect(dup.body).toEqual({ received: true, duplicate: true });
      const orderPaid = await webhook(connectionId, event('order.paid', p), {
        eventId: 'evt_dup_0002',
      }).expect(200);
      expect(orderPaid.body.status).toBe('PROCESSED');
      expect(await gatewayPayments(a)).toHaveLength(1);
      const logged = await inTenant<{ eventId: string; status: string; signatureValid: boolean }[]>(a, (tx) =>
        tx.inboundWebhookEvent.findMany({
          where: { tenantId: a.tenantId, provider: 'razorpay' },
          orderBy: { receivedAt: 'asc' },
        }),
      );
      expect(logged.map((e) => [e.eventId, e.status, e.signatureValid])).toEqual([
        ['evt_dup_0001', 'PROCESSED', true],
        ['evt_dup_0002', 'PROCESSED', true],
      ]);
    });

    it('rejects and logs webhooks with an invalid or missing signature', async () => {
      const p = fake.payments.get(ids.pay1)!;
      const bad = await webhook(connectionId, event('payment.captured', p), {
        secret: 'guessed-secret',
        eventId: 'evt_forged_01',
      }).expect(400);
      expect(bad.body.code).toBe('INVALID_SIGNATURE');
      await webhook(connectionId, event('payment.captured', p), {
        signature: null,
        eventId: 'evt_forged_02',
      }).expect(400);
      const rejected = await inTenant<
        { eventId: string; status: string; error: string | null; payload: unknown }[]
      >(a, (tx) =>
        tx.inboundWebhookEvent.findMany({ where: { tenantId: a.tenantId, signatureValid: false } }),
      );
      expect(rejected).toHaveLength(2);
      expect(
        rejected.every((e) => e.status === 'FAILED' && e.eventId.startsWith('invalid:') && !!e.error),
      ).toBe(true);
      expect(rejected.map((e) => (e.payload as { claimedEventId: string }).claimedEventId).sort()).toEqual([
        'evt_forged_01',
        'evt_forged_02',
      ]);
      // A forged delivery can't pre-empt the genuine event id: it still processes.
      expect(
        (await webhook(connectionId, event('payment.captured', p), { eventId: 'evt_forged_01' }).expect(200))
          .body.status,
      ).toBe('PROCESSED');

      await webhook('00000000-0000-4000-8000-000000000000', event('payment.captured', p)).expect(404);
      await webhook('not-a-uuid', event('payment.captured', p)).expect(404);
      const status = await a.as('get', '/api/v1/gateways/razorpay').expect(200);
      expect(status.body.stats).toMatchObject({
        webhooksRejected: 2,
        webhooksReceived: 3,
        paymentsRecorded: 1,
        ordersPaid: 1,
      });
      expect(status.body.lastWebhook).toMatchObject({
        signatureValid: true,
        eventType: 'payment.captured',
        status: 'PROCESSED',
      });
      expect(await gatewayPayments(a)).toHaveLength(1);
    });

    it('records a capture first seen by webhook on a partially paid invoice; a later verify is idempotent', async () => {
      const inv = await issuedInvoice(a, ids.client, 10000);
      await a
        .as('post', '/api/v1/payments')
        .send({ invoiceId: inv.id, amount: 1800, method: 'BANK_TRANSFER' })
        .expect(201);
      expect((await a.as('get', `/api/v1/invoices/${inv.id}`).expect(200)).body).toMatchObject({
        status: 'PARTIALLY_PAID',
        balanceDue: '10000.00',
      });
      const token = await payLink(a, inv.id);
      const order = await pub('post', token, '/order').expect(200);
      expect(order.body.amount).toBe(paise('10000.00'));
      const p = fake.pay(order.body.orderId, 'captured', 'card');

      const hook = await webhook(connectionId, event('payment.captured', p), {
        eventId: `evt_${rand()}`,
      }).expect(200);
      expect(hook.body.status).toBe('PROCESSED');
      const after = await a.as('get', `/api/v1/invoices/${inv.id}`).expect(200);
      expect(after.body).toMatchObject({ status: 'PAID', amountPaid: '11800.00', balanceDue: '0.00' });
      const online = after.body.payments.find((x: { gateway: string }) => x.gateway === 'RAZORPAY');
      expect(online).toMatchObject({ method: 'CARD', amount: '10000.00', reference: p.id });

      const late = await pub('post', token, '/verify').send(verifyBody(order.body.orderId, p.id)).expect(200);
      expect(late.body).toMatchObject({ status: 'paid', receiptNumber: online.receiptNumber });
      expect(await gatewayPayments(a, inv.id)).toHaveLength(1);
    });

    it('records money received above the balance (or on a cancelled invoice) and flags it, never making the balance negative', async () => {
      const inv = await issuedInvoice(a, ids.client, 1000); // 1180.00
      const token = await payLink(a, inv.id);
      const stale = await pub('post', token, '/order').expect(200); // client opens checkout for 1180.00…
      await a
        .as('post', '/api/v1/payments')
        .send({ invoiceId: inv.id, amount: 180, method: 'CASH' })
        .expect(201); // …then pays 180 in cash
      const p = fake.pay(stale.body.orderId); // …and still completes the online payment of 1180.00
      expect(
        (await webhook(connectionId, event('payment.captured', p), { eventId: `evt_${rand()}` }).expect(200))
          .body.status,
      ).toBe('PROCESSED');
      const after = await a.as('get', `/api/v1/invoices/${inv.id}`).expect(200);
      expect(after.body).toMatchObject({ status: 'PAID', amountPaid: '1360.00', balanceDue: '0.00' });
      const online = after.body.payments.find((x: { gateway: string }) => x.gateway === 'RAZORPAY');
      expect(online).toMatchObject({ amount: '1180.00', status: 'SUCCEEDED' });
      expect(online.notes).toContain('Overpayment of 180.00 INR');
      const audit = await inTenant<{ summary: string; changes: unknown }>(a, (tx) =>
        tx.auditLog.findFirstOrThrow({ where: { tenantId: a.tenantId, entityId: online.id } }),
      );
      expect(audit.summary).toContain('needs review');
      expect(audit.changes).toMatchObject({
        overpaidBy: '180.00',
        invoiceStatus: { from: 'PARTIALLY_PAID', to: 'PAID' },
      });

      const cancelled = await issuedInvoice(a, ids.client, 400);
      const t2 = await payLink(a, cancelled.id);
      const o2 = await pub('post', t2, '/order').expect(200);
      await a.as('post', `/api/v1/invoices/${cancelled.id}/cancel`).expect(200);
      const p2 = fake.pay(o2.body.orderId);
      expect(
        (await webhook(connectionId, event('payment.captured', p2), { eventId: `evt_${rand()}` }).expect(200))
          .body.status,
      ).toBe('PROCESSED');
      const c = await a.as('get', `/api/v1/invoices/${cancelled.id}`).expect(200);
      expect(c.body).toMatchObject({ status: 'CANCELLED', balanceDue: '0.00', amountPaid: '472.00' });
      expect(c.body.payments[0].notes).toContain('Received while the invoice was cancelled');
    });

    it('concurrent verify + webhook deliveries record exactly one payment', async () => {
      const inv = await issuedInvoice(a, ids.client, 2500);
      const token = await payLink(a, inv.id);
      const order = await pub('post', token, '/order').expect(200);
      const p = fake.pay(order.body.orderId);
      const evt = event('payment.captured', p);
      const results = await Promise.all([
        pub('post', token, '/verify').send(verifyBody(order.body.orderId, p.id)),
        webhook(connectionId, evt, { eventId: `evt_${rand()}` }),
        webhook(connectionId, event('order.paid', p), { eventId: `evt_${rand()}` }),
        pub('post', token, '/verify').send(verifyBody(order.body.orderId, p.id)),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      const receipts = new Set([results[0]!.body.receiptNumber, results[3]!.body.receiptNumber]);
      expect(receipts.size).toBe(1);
      const recorded = await gatewayPayments(a, inv.id);
      expect(recorded).toHaveLength(1);
      expect(recorded[0]!.receiptNumber).toBe(results[0]!.body.receiptNumber);
      expect((await a.as('get', `/api/v1/invoices/${inv.id}`).expect(200)).body.status).toBe('PAID');
    });

    it('payment.failed marks the order FAILED and publishes payment.failed; failed payments are never recorded', async () => {
      const inv = await issuedInvoice(a, ids.client, 999.99);
      ids.inv4 = inv.id;
      const token = await payLink(a, inv.id);
      ids.token4 = token;
      const order = await pub('post', token, '/order').expect(200);
      expect(order.body.amount).toBe(paise(inv.balanceDue));
      const p = fake.pay(order.body.orderId, 'failed', 'card');

      const res = await webhook(connectionId, event('payment.failed', p), {
        eventId: `evt_${rand()}`,
      }).expect(200);
      expect(res.body.status).toBe('PROCESSED');
      const po = await inTenant<{ status: string }>(a, (tx) =>
        tx.paymentOrder.findFirstOrThrow({ where: { gatewayOrderId: order.body.orderId } }),
      );
      expect(po.status).toBe('FAILED');
      const failed = await inTenant<{ payload: unknown }[]>(a, (tx) =>
        tx.outboxEvent.findMany({ where: { tenantId: a.tenantId, type: 'payment.failed' } }),
      );
      expect(failed).toHaveLength(1);
      expect(failed[0]!.payload).toMatchObject({
        invoiceId: inv.id,
        gatewayOrderId: order.body.orderId,
        gatewayPaymentId: p.id,
        reason: 'Payment declined by the bank',
        gateway: 'RAZORPAY',
      });

      // Even with a valid signature, a failed payment is never recorded as paid.
      const verify = await pub('post', token, '/verify')
        .send(verifyBody(order.body.orderId, p.id))
        .expect(400);
      expect(verify.body.code).toBe('PAYMENT_FAILED');
      expect(await gatewayPayments(a, inv.id)).toHaveLength(0);
      expect((await a.as('get', `/api/v1/invoices/${inv.id}`).expect(200)).body.status).toBe('ISSUED');

      // The next attempt gets a fresh order (failed orders are not reused).
      const retry = await pub('post', token, '/order').expect(200);
      expect(retry.body.orderId).not.toBe(order.body.orderId);
      ids.order4 = retry.body.orderId;
    });
  });

  describe('reconciliation', () => {
    it('reports authorised payments as pending and records the capture on refresh', async () => {
      const p = fake.pay(ids.order4, 'authorized', 'netbanking');
      const pending = await pub('post', ids.token4, '/verify').send(verifyBody(ids.order4, p.id)).expect(200);
      expect(pending.body).toMatchObject({ status: 'pending', receiptNumber: null });
      expect(await gatewayPayments(a, ids.inv4)).toHaveLength(0);

      // Captured later in Razorpay, but the webhook never arrived.
      fake.payments.get(p.id)!.status = 'captured';
      const po = await inTenant<{ id: string }>(a, (tx) =>
        tx.paymentOrder.findFirstOrThrow({ where: { gatewayOrderId: ids.order4 } }),
      );
      const res = await financeMgr
        .as('post', `/api/v1/gateways/razorpay/orders/${po.id}/refresh`)
        .expect(200);
      expect(res.body).toMatchObject({
        recorded: 1,
        alreadyRecorded: 0,
        pending: 0,
        failed: 0,
        order: { id: po.id, status: 'PAID', gatewayOrderId: ids.order4 },
      });
      expect(res.body.order.payment).toMatchObject({
        gatewayPaymentId: p.id,
        method: 'NET_BANKING',
        status: 'SUCCEEDED',
      });
      expect((await a.as('get', `/api/v1/invoices/${ids.inv4}`).expect(200)).body).toMatchObject({
        status: 'PAID',
        balanceDue: '0.00',
      });

      const again = await a.as('post', `/api/v1/gateways/razorpay/orders/${po.id}/refresh`).expect(200);
      expect(again.body).toMatchObject({ recorded: 0, alreadyRecorded: 1 });
      expect(await gatewayPayments(a, ids.inv4)).toHaveLength(1);
      const audit = await inTenant<unknown[]>(a, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId: a.tenantId, action: 'payment_order.reconciled', entityId: po.id },
        }),
      );
      expect(audit).toHaveLength(2);
    });

    it('lists orders with status and linked payment', async () => {
      const res = await a.as('get', '/api/v1/gateways/razorpay/orders?pageSize=50').expect(200);
      expect(res.body.total).toBe(res.body.items.length);
      const byOrder = new Map(res.body.items.map((o: { gatewayOrderId: string }) => [o.gatewayOrderId, o]));
      expect(byOrder.get(ids.order1)).toMatchObject({
        status: 'PAID',
        invoiceNumber: ids.inv1Number,
        clientName: 'Acme Client',
        amount: '11800.00',
        payment: { receiptNumber: ids.receipt1, gatewayPaymentId: ids.pay1 },
      });
      expect(
        res.body.items.some(
          (o: { status: string; payment: unknown }) => o.status === 'FAILED' && o.payment === null,
        ),
      ).toBe(true);
      const failedOnly = await a.as('get', '/api/v1/gateways/razorpay/orders?status=FAILED').expect(200);
      expect(failedOnly.body.items.every((o: { status: string }) => o.status === 'FAILED')).toBe(true);
    });
  });

  describe('isolation, revocation and permissions', () => {
    it("company B can't use its links, webhooks or APIs against company A", async () => {
      const invB = await issuedInvoice(b, ids.clientB, 500);
      const tokenB = await payLink(b, invB.id);
      // Not connected yet: offline instructions only.
      const offline = await pub('get', tokenB).expect(200);
      expect(offline.body).toMatchObject({ payable: true, online: null });
      expect(offline.body.onlineUnavailableReason).toMatch(/isn't enabled/);
      expect((await pub('post', tokenB, '/order').expect(409)).body.code).toBe('GATEWAY_NOT_CONNECTED');

      fake.accounts.set(B.keyId, B.keySecret);
      const connB = await b.as('post', '/api/v1/integrations/razorpay/connect').send(B).expect(200);
      expect(connB.body.connection.id).not.toBe(connectionId);
      const orderB = await pub('post', tokenB, '/order').expect(200);
      expect(orderB.body.keyId).toBe(B.keyId);
      expect(fake.orders.get(orderB.body.orderId)).toMatchObject({
        keyId: B.keyId,
        notes: { tenantId: b.tenantId, invoiceId: invB.id },
      });

      // B's token can't verify A's order (even with A's valid signature)…
      const pA = fake.pay(ids.order1);
      await pub('post', tokenB, '/verify').send(verifyBody(ids.order1, pA.id)).expect(404);
      // …and A's token can't verify B's order.
      const pB = fake.pay(orderB.body.orderId);
      await pub('post', ids.token1, '/verify')
        .send(verifyBody(orderB.body.orderId, pB.id, B.keySecret))
        .expect(404);
      // A's webhook endpoint ignores B's orders; B's endpoint rejects A's secret.
      const viaA = await webhook(connectionId, event('payment.captured', pB), {
        eventId: `evt_${rand()}`,
      }).expect(200);
      expect(viaA.body.status).toBe('IGNORED');
      await webhook(connB.body.connection.id, event('payment.captured', pB), {
        eventId: `evt_${rand()}`,
      }).expect(400);
      expect(await gatewayPayments(b)).toHaveLength(0);
      const poB = await inTenant<{ status: string }>(b, (tx) =>
        tx.paymentOrder.findFirstOrThrow({ where: { gatewayOrderId: orderB.body.orderId } }),
      );
      expect(poB.status).toBe('CREATED');

      // Staff APIs are tenant-scoped.
      const poA = await inTenant<{ id: string }>(a, (tx) =>
        tx.paymentOrder.findFirstOrThrow({ where: { gatewayOrderId: ids.order1 } }),
      );
      await b.as('post', `/api/v1/gateways/razorpay/orders/${poA.id}/refresh`).expect(404);
      expect(
        (await b.as('get', '/api/v1/gateways/razorpay/orders').expect(200)).body.items.map(
          (o: { gatewayOrderId: string }) => o.gatewayOrderId,
        ),
      ).toEqual([orderB.body.orderId]);
      await b.as('post', `/api/v1/invoices/${ids.inv1}/pay-link`).expect(404);
      await b.as('delete', `/api/v1/invoices/${ids.inv1}/pay-links`).expect(404);
      expect((await b.as('get', '/api/v1/gateways/razorpay').expect(200)).body.connection.id).toBe(
        connB.body.connection.id,
      );
      await b.as('delete', `/api/v1/integrations/connections/${connectionId}`).expect(404);

      // B's capture still works through B's own webhook.
      const ok = await webhook(connB.body.connection.id, event('payment.captured', pB), {
        secret: B.webhookSecret,
        eventId: `evt_${rand()}`,
      }).expect(200);
      expect(ok.body.status).toBe('PROCESSED');
      expect(await gatewayPayments(b)).toHaveLength(1);
    });

    it('revoked and expired links stop working; only the newest 5 links stay active', async () => {
      const inv = await issuedInvoice(a, ids.client, 300);
      const tokens: string[] = [];
      for (let i = 0; i < 6; i++) tokens.push(await payLink(a, inv.id));
      const active = await inTenant<unknown[]>(a, (tx) =>
        tx.shareLink.findMany({ where: { tenantId: a.tenantId, entityId: inv.id, revokedAt: null } }),
      );
      expect(active).toHaveLength(5);
      await pub('get', tokens[0]!).expect(404);
      await pub('get', tokens[5]!).expect(200);

      await inTenant(a, (tx) =>
        tx.shareLink.update({
          where: { tokenHash: sha256(tokens[4]!) },
          data: { expiresAt: new Date(Date.now() - 1000) },
        }),
      );
      expect((await pub('get', tokens[4]!).expect(404)).body.code).toBe('PAY_LINK_EXPIRED');

      await a.as('delete', `/api/v1/invoices/${inv.id}/pay-links`).expect(204);
      for (const t of [tokens[5]!, tokens[3]!])
        expect((await pub('get', t).expect(404)).body.code).toBe('PAY_LINK_INVALID');
      await pub('post', tokens[5]!, '/order').expect(404);
      await pub('post', tokens[5]!, '/verify')
        .send(verifyBody('order_Abcdef123456', 'pay_Abcdef123456'))
        .expect(404);
      const revokedAudit = await inTenant<unknown[]>(a, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId: a.tenantId, action: 'pay_link.revoked', entityId: inv.id },
        }),
      );
      expect(revokedAudit).toHaveLength(1);
    });

    it('enforces permissions', async () => {
      const inv = await issuedInvoice(a, ids.client, 100);
      await employee.as('post', `/api/v1/invoices/${inv.id}/pay-link`).expect(403);
      await employee.as('delete', `/api/v1/invoices/${inv.id}/pay-links`).expect(403);
      await employee.as('get', '/api/v1/gateways/razorpay').expect(403);
      await employee.as('get', '/api/v1/gateways/razorpay/orders').expect(403);
      await employee.as('post', '/api/v1/integrations/razorpay/connect').send(A).expect(403);
      // invoices.view alone (no payments.record / invoices.issue) is not enough.
      await salesMgr.as('post', `/api/v1/invoices/${inv.id}/pay-link`).expect(403);
      await financeMgr.as('post', `/api/v1/invoices/${inv.id}/pay-link`).expect(201);
      await financeMgr.as('get', '/api/v1/gateways/razorpay/orders').expect(200);
      await financeMgr.as('post', '/api/v1/integrations/razorpay/connect').send(A).expect(403);
      const po = await inTenant<{ id: string }>(a, (tx) =>
        tx.paymentOrder.findFirstOrThrow({ where: { gatewayOrderId: ids.order1 } }),
      );
      await employee.as('post', `/api/v1/gateways/razorpay/orders/${po.id}/refresh`).expect(403);
    });

    it('flags the connection when Razorpay rejects the stored keys, and reconnecting restores it', async () => {
      const inv = await issuedInvoice(a, ids.client, 650);
      const token = await payLink(a, inv.id);
      fake.accounts.delete(A.keyId); // keys regenerated in the Razorpay dashboard
      expect((await pub('post', token, '/order').expect(503)).body.code).toBe('GATEWAY_UNAVAILABLE');
      const status = await a.as('get', '/api/v1/gateways/razorpay').expect(200);
      expect(status.body.connection).toMatchObject({ status: 'ERROR' });
      expect(status.body.connection.lastError).toMatch(/rejected the stored API keys/);
      expect((await pub('get', token).expect(200)).body).toMatchObject({
        online: null,
        onlineUnavailableReason: 'Online payment is temporarily unavailable.',
      });
      const flagged = await inTenant<unknown[]>(a, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId: a.tenantId, action: 'integration.error', entityId: connectionId },
        }),
      );
      expect(flagged).toHaveLength(1);
      expect(
        await inTenant<number>(a, (tx) =>
          tx.outboxEvent.count({ where: { tenantId: a.tenantId, type: 'integration.error' } }),
        ),
      ).toBe(1);

      fake.accounts.set(A.keyId, A.keySecret);
      await a.as('post', '/api/v1/integrations/razorpay/connect').send(A).expect(200);
      expect((await a.as('get', '/api/v1/gateways/razorpay').expect(200)).body.connection).toMatchObject({
        status: 'CONNECTED',
        lastError: null,
      });
      expect((await pub('get', token).expect(200)).body.online).toMatchObject({
        provider: 'razorpay',
        mode: 'test',
      });
    });

    it('disconnecting wipes the credentials; pay pages fall back to offline instructions', async () => {
      const inv = await issuedInvoice(a, ids.client, 700);
      const token = await payLink(a, inv.id);
      await a.as('delete', `/api/v1/integrations/connections/${connectionId}`).expect(204);
      const gone = await inTenant<unknown>(a, (tx) =>
        tx.integrationConnection.findUnique({ where: { id: connectionId } }),
      );
      expect(gone).toBeNull();
      expect((await a.as('get', '/api/v1/gateways/razorpay').expect(200)).body).toMatchObject({
        connected: false,
        connection: null,
      });
      expect((await pub('get', token).expect(200)).body).toMatchObject({ payable: true, online: null });
      expect((await pub('post', token, '/order').expect(409)).body.code).toBe('GATEWAY_NOT_CONNECTED');
      await webhook(connectionId, event('payment.captured', fake.payments.get(ids.pay1)!), {
        eventId: `evt_${rand()}`,
      }).expect(404);
      const audit = await inTenant<unknown[]>(a, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId: a.tenantId, action: 'integration.disconnected', entityId: connectionId },
        }),
      );
      expect(audit).toHaveLength(1);
    });
  });
});
