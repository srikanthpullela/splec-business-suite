import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { fiscalYearLabel } from '@splec/shared';
import { Db } from '../src/core/db/db.service';
import { OverdueSweepService } from '../src/modules/finance/overdue-sweep.service';
import { createTestApp, registerCompany, type TestCompany } from './helpers';

const iso = (offsetDays: number) => {
  // Company default time zone is Asia/Kolkata.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

describe('Finance (e2e)', () => {
  let app: NestExpressApplication;
  let db: Db;
  let a: TestCompany;
  let b: TestCompany;
  let employee: TestCompany;
  let financeMgr: TestCompany;
  const ids: Record<string, string> = {};

  /** Adds a new user to company A with the given system role and returns a helper scoped to A. */
  async function memberOfA(roleKey: string): Promise<TestCompany> {
    const other = await registerCompany(app);
    const me = await other.as('get', '/api/v1/auth/me').expect(200);
    const membershipId = await db.tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: a.tenantId, key: roleKey } });
        return (await tx.membership.create({ data: { tenantId: a.tenantId, userId: me.body.user.id, roleId: role.id } })).id;
      },
      { tenantId: a.tenantId },
    );
    const sw = await other.as('post', '/api/v1/auth/switch-tenant').send({ tenantId: a.tenantId }).expect(200);
    const server = app.getHttpServer();
    const token = sw.body.accessToken as string;
    return { ...other, token, tenantId: a.tenantId, membershipId, as: (m, url) => request(server)[m](url).set('Authorization', `Bearer ${token}`) };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(Db);
    a = await registerCompany(app);
    b = await registerCompany(app);
    await db.tenant(
      async (tx) => {
        await tx.companyProfile.update({
          where: { tenantId: a.tenantId },
          data: { legalName: 'Splec Developers Pvt Ltd', gstin: '36ABCDE1234F1Z5', stateCode: '36', state: 'Telangana', city: 'Hyderabad', fiscalYearStartMonth: 4 },
        });
        ids.clientTs = (await tx.client.create({ data: { tenantId: a.tenantId, name: 'Hyd Client', stateCode: '36', gstin: '36AAAAA1111A1Z5', paymentTermsDays: 30 } })).id;
        ids.clientKa = (await tx.client.create({ data: { tenantId: a.tenantId, name: 'Blr Client', stateCode: '29', paymentTermsDays: 15 } })).id;
        ids.clientUs = (await tx.client.create({ data: { tenantId: a.tenantId, name: 'US Client', country: 'US' } })).id;
        ids.project = (
          await tx.project.create({
            data: { tenantId: a.tenantId, code: 'FIN-1', name: 'Finance Portal', clientId: ids.clientTs, contractValue: '200000', budget: '50000' },
          })
        ).id;
      },
      { tenantId: a.tenantId },
    );
    employee = await memberOfA('employee');
    financeMgr = await memberOfA('finance_manager');
  });

  afterAll(async () => app.close());

  it('creates an intra-state draft with CGST + SGST', async () => {
    const res = await a
      .as('post', '/api/v1/invoices')
      .send({
        clientId: ids.clientTs,
        projectId: ids.project,
        issueDate: iso(0),
        items: [
          { description: 'Development sprint', quantity: 2, unitPrice: 50000, discountPercent: 10, taxRate: 18 },
          { description: 'Hosting setup', hsnSac: '998314', quantity: 1, unitPrice: '1000.50' },
        ],
      })
      .expect(201);
    ids.inv1 = res.body.id;
    expect(res.body.status).toBe('DRAFT');
    expect(res.body.number).toMatch(/^DRAFT-/);
    expect(res.body.taxMode).toBe('INTRA_STATE');
    expect(res.body.dueDate).toBe(iso(30));
    expect(res.body).toMatchObject({
      subtotal: '101000.50',
      discountTotal: '10000.00',
      taxableAmount: '91000.50',
      cgstTotal: '8190.05',
      sgstTotal: '8190.05',
      igstTotal: '0.00',
      taxTotal: '16380.10',
      total: '107380.60',
      balanceDue: '107380.60',
    });
    expect(res.body.items[1]).toMatchObject({ hsnSac: '998314', cgstAmount: '90.05', total: '1180.60' });
    expect(res.body.seller.gstin).toBe('36ABCDE1234F1Z5');
  });

  it('creates an inter-state draft with IGST and an export draft with no GST', async () => {
    const inter = await a
      .as('post', '/api/v1/invoices')
      .send({ clientId: ids.clientKa, issueDate: iso(0), dueDate: iso(30), items: [{ description: 'Consulting', quantity: 1, unitPrice: 10000 }] })
      .expect(201);
    ids.inv2 = inter.body.id;
    expect(inter.body).toMatchObject({ taxMode: 'INTER_STATE', igstTotal: '1800.00', cgstTotal: '0.00', total: '11800.00' });

    const exp = await a.as('post', '/api/v1/invoices').send({ clientId: ids.clientUs, items: [{ description: 'Export work', quantity: 1, unitPrice: 5000 }] }).expect(201);
    expect(exp.body).toMatchObject({ taxMode: 'EXPORT', taxTotal: '0.00', total: '5000.00', exportNote: 'Supply meant for export' });
    ids.inv3 = exp.body.id;

    const upd = await a.as('patch', `/api/v1/invoices/${ids.inv3}`).send({ items: [{ description: 'Export work', quantity: 2, unitPrice: 5000 }] }).expect(200);
    expect(upd.body.total).toBe('10000.00');
  });

  it('rejects invalid GST rates and issuing empty drafts', async () => {
    await a.as('post', '/api/v1/invoices').send({ clientId: ids.clientTs, items: [{ description: 'x', quantity: 1, unitPrice: 1, taxRate: 7 }] }).expect(400);
    const empty = await a.as('post', '/api/v1/invoices').send({ clientId: ids.clientTs, items: [] }).expect(201);
    await a.as('post', `/api/v1/invoices/${empty.body.id}/issue`).expect(400);
    await a.as('delete', `/api/v1/invoices/${empty.body.id}`).expect(204);
    await a.as('get', `/api/v1/invoices/${empty.body.id}`).expect(404);
  });

  it('issues with sequential fiscal-year numbers and snapshots parties', async () => {
    const fy = fiscalYearLabel(iso(0), 4);
    const preview = await a.as('get', '/api/v1/invoices/next-number').expect(200);
    expect(preview.body.number).toBe(`INV/${fy}/0001`);
    const one = await a.as('post', `/api/v1/invoices/${ids.inv1}/issue`).expect(200);
    expect(one.body).toMatchObject({ number: `INV/${fy}/0001`, status: 'ISSUED' });
    expect(one.body.buyer).toMatchObject({ name: 'Hyd Client', gstin: '36AAAAA1111A1Z5' });
    expect(one.body.issuedAt).toBeTruthy();
    const two = await a.as('post', `/api/v1/invoices/${ids.inv2}/issue`).expect(200);
    expect(two.body.number).toBe(`INV/${fy}/0002`);
    await a.as('post', `/api/v1/invoices/${ids.inv1}/issue`).expect(409);
    await a.as('patch', `/api/v1/invoices/${ids.inv1}`).send({ notes: 'x' }).expect(409);
    await a.as('delete', `/api/v1/invoices/${ids.inv1}`).expect(409);
  });

  it('records partial and full payments, rejects overpayment, and refunds', async () => {
    const p1 = await a.as('post', '/api/v1/payments').send({ invoiceId: ids.inv1, amount: 50000, method: 'UPI', reference: 'UTR123' }).expect(201);
    expect(p1.body).toMatchObject({ receiptNumber: 'RCPT-00001', gateway: 'MANUAL', status: 'SUCCEEDED', amount: '50000.00' });
    let inv = await a.as('get', `/api/v1/invoices/${ids.inv1}`).expect(200);
    expect(inv.body).toMatchObject({ status: 'PARTIALLY_PAID', amountPaid: '50000.00', balanceDue: '57380.60' });

    await a.as('post', '/api/v1/payments').send({ invoiceId: ids.inv1, amount: '57380.61', method: 'BANK_TRANSFER' }).expect(400);
    await a.as('post', '/api/v1/payments').send({ invoiceId: ids.inv1, amount: 0, method: 'CASH' }).expect(400);
    await a.as('post', '/api/v1/payments').send({ invoiceId: ids.inv3, amount: 10, method: 'CASH' }).expect(409); // draft

    const p2 = await a.as('post', '/api/v1/payments').send({ invoiceId: ids.inv1, amount: '57380.60', method: 'BANK_TRANSFER' }).expect(201);
    expect(p2.body.receiptNumber).toBe('RCPT-00002');
    inv = await a.as('get', `/api/v1/invoices/${ids.inv1}`).expect(200);
    expect(inv.body).toMatchObject({ status: 'PAID', balanceDue: '0.00', amountPaid: '107380.60' });
    expect(inv.body.payments).toHaveLength(2);
    await a.as('post', '/api/v1/payments').send({ invoiceId: ids.inv1, amount: 1, method: 'CASH' }).expect(409);

    ids.p1 = p1.body.id;
    const r = await a.as('post', `/api/v1/payments/${p2.body.id}/refund`).send({ reason: 'Duplicate transfer' }).expect(200);
    expect(r.body.status).toBe('REFUNDED');
    await a.as('post', `/api/v1/payments/${p2.body.id}/refund`).send({}).expect(409);
    inv = await a.as('get', `/api/v1/invoices/${ids.inv1}`).expect(200);
    expect(inv.body).toMatchObject({ status: 'PARTIALLY_PAID', amountPaid: '50000.00', balanceDue: '57380.60' });

    const list = await a.as('get', `/api/v1/payments?invoiceId=${ids.inv1}`).expect(200);
    expect(list.body.total).toBe(2);
    const audit = await db.tenant((tx) => tx.auditLog.findMany({ where: { tenantId: a.tenantId, entityType: 'payment' } }), { tenantId: a.tenantId });
    expect(audit.map((x) => x.action).sort()).toEqual(['payment.recorded', 'payment.recorded', 'payment.refunded']);
    const events = await db.tenant((tx) => tx.outboxEvent.count({ where: { tenantId: a.tenantId, type: 'payment.received' } }), { tenantId: a.tenantId });
    expect(events).toBe(2);
    const refundEv = await db.tenant((tx) => tx.outboxEvent.findFirst({ where: { tenantId: a.tenantId, type: 'payment.refunded' } }), { tenantId: a.tenantId });
    expect(refundEv?.payload).toMatchObject({ paymentId: p2.body.id, receiptNumber: 'RCPT-00002', invoiceId: ids.inv1, amount: '57380.60', currency: 'INR', reason: 'Duplicate transfer' });
  });

  it('blocks cancelling invoices with payments; allows cancelling unpaid ones', async () => {
    await a.as('post', `/api/v1/invoices/${ids.inv1}/cancel`).expect(409);
    const c = await a.as('post', `/api/v1/invoices/${ids.inv2}/cancel`).expect(200);
    expect(c.body.status).toBe('CANCELLED');
    const ev = await db.tenant((tx) => tx.outboxEvent.findMany({ where: { tenantId: a.tenantId, type: 'invoice.cancelled' } }), { tenantId: a.tenantId });
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ invoiceId: ids.inv2, invoiceNumber: c.body.number, total: '11800.00', previousStatus: 'ISSUED' });
    await a.as('post', '/api/v1/payments').send({ invoiceId: ids.inv2, amount: 1, method: 'CASH' }).expect(409);
  });

  it('overdue sweep marks past-due invoices OVERDUE and publishes the event once', async () => {
    const res = await a
      .as('post', '/api/v1/invoices')
      .send({ clientId: ids.clientKa, issueDate: iso(-40), dueDate: iso(-10), items: [{ description: 'Old work', quantity: 1, unitPrice: 2000 }] })
      .expect(201);
    ids.inv4 = res.body.id;
    await a.as('post', `/api/v1/invoices/${ids.inv4}/issue`).expect(200);
    const listed = await a.as('get', '/api/v1/invoices?status=OVERDUE').expect(200);
    expect(listed.body.items.map((i: { id: string }) => i.id)).toEqual([ids.inv4]);
    expect(listed.body.items[0].isOverdue).toBe(true);

    const sweep = app.get(OverdueSweepService);
    await sweep.sweepOverdue();
    await sweep.sweepOverdue();
    const inv = await a.as('get', `/api/v1/invoices/${ids.inv4}`).expect(200);
    expect(inv.body.status).toBe('OVERDUE');
    const inv1 = await a.as('get', `/api/v1/invoices/${ids.inv1}`).expect(200);
    expect(inv1.body.status).toBe('PARTIALLY_PAID');
    const count = await db.tenant(
      (tx) => tx.outboxEvent.count({ where: { tenantId: a.tenantId, type: 'invoice.overdue', payload: { path: ['invoiceId'], equals: ids.inv4 } } }),
      { tenantId: a.tenantId },
    );
    expect(count).toBe(1);

    const stats = await a.as('get', '/api/v1/invoices/stats').expect(200);
    expect(stats.body).toMatchObject({ overdue: '2360.00', overdueCount: 1, outstanding: '59740.60', draftCount: 1 });
  });

  it('enforces expense approval rules', async () => {
    const e1 = await a
      .as('post', '/api/v1/expenses')
      .send({ category: 'SOFTWARE_SUBSCRIPTIONS', description: 'GitHub seats', amount: 10000, taxAmount: 1525.42, expenseDate: iso(-1), projectId: ids.project })
      .expect(201);
    expect(e1.body).toMatchObject({ status: 'SUBMITTED', amount: '10000.00', projectName: 'Finance Portal' });
    expect(e1.body.createdBy.membershipId).toBe(a.membershipId);
    await a.as('post', `/api/v1/expenses/${e1.body.id}/approve`).expect(200); // owner may approve own

    const e2 = await financeMgr.as('post', '/api/v1/expenses').send({ category: 'TRAVEL', description: 'Client visit', amount: 3000, expenseDate: iso(-2) }).expect(201);
    const self = await financeMgr.as('post', `/api/v1/expenses/${e2.body.id}/approve`).expect(403);
    expect(self.body.code).toBe('SELF_APPROVAL');
    await financeMgr.as('post', `/api/v1/expenses/${e2.body.id}/mark-paid`).expect(409); // not approved yet
    const ok = await a.as('post', `/api/v1/expenses/${e2.body.id}/approve`).expect(200);
    expect(ok.body.approvedBy.membershipId).toBe(a.membershipId);
    const paid = await financeMgr.as('post', `/api/v1/expenses/${e2.body.id}/mark-paid`).expect(200);
    expect(paid.body.status).toBe('PAID');
    await a.as('patch', `/api/v1/expenses/${e2.body.id}`).send({ amount: 1 }).expect(409);
    await financeMgr.as('delete', `/api/v1/expenses/${e2.body.id}`).expect(409);

    const e3 = await a.as('post', '/api/v1/expenses').send({ category: 'MARKETING', description: 'Ads', amount: 700, expenseDate: iso(-1) }).expect(201);
    await financeMgr.as('post', `/api/v1/expenses/${e3.body.id}/reject`).send({}).expect(400);
    const rej = await financeMgr.as('post', `/api/v1/expenses/${e3.body.id}/reject`).send({ reason: 'Not budgeted' }).expect(200);
    expect(rej.body.status).toBe('REJECTED');
    expect(rej.body.rejectionReason).toBe('Not budgeted');
    expect(rej.body.notes).toBeNull();
    const reapproved = await a.as('post', `/api/v1/expenses/${e3.body.id}/approve`).expect(200);
    expect(reapproved.body.rejectionReason).toBeNull();
    await financeMgr.as('post', `/api/v1/expenses/${e3.body.id}/reject`).send({ reason: 'Not budgeted' }).expect(200);
    const evs = await db.tenant(
      (tx) => tx.outboxEvent.findMany({ where: { tenantId: a.tenantId, type: { in: ['expense.approved', 'expense.rejected'] } } }),
      { tenantId: a.tenantId },
    );
    expect(evs.filter((e) => e.type === 'expense.approved')).toHaveLength(3);
    const rejected = evs.filter((e) => e.type === 'expense.rejected');
    expect(rejected).toHaveLength(2);
    expect(rejected[0]!.payload).toMatchObject({ expenseId: e3.body.id, amount: '700.00', reason: 'Not budgeted', decidedById: financeMgr.membershipId });
    ids.e1 = e1.body.id;

    await a.as('post', '/api/v1/expenses').send({ category: 'OTHER', description: 'x', amount: 10, expenseDate: iso(0), projectId: '00000000-0000-0000-0000-000000000000' }).expect(400);
    const list = await a.as('get', '/api/v1/expenses?status=APPROVED,PAID').expect(200);
    expect(list.body.total).toBe(2);
    const sum = await a.as('get', '/api/v1/expenses/summary?status=APPROVED,PAID').expect(200);
    expect(sum.body).toMatchObject({ total: '13000.00', count: 2 });
    expect(sum.body.byStatus.find((x: { status: string }) => x.status === 'REJECTED')).toMatchObject({ amount: '700.00', count: 1 });
  });

  it('computes the financial summary', async () => {
    const res = await a.as('get', `/api/v1/finance/summary?from=${iso(-60)}&to=${iso(0)}`).expect(200);
    const s = res.body;
    expect(s).toMatchObject({
      currency: 'INR',
      invoicedRevenue: '109740.60',
      collected: '50000.00',
      outstandingReceivables: '59740.60',
      overdueAmount: '2360.00',
      overdueCount: 1,
      expenses: '13000.00',
      netCash: '37000.00',
      disclaimer: 'Management figures for decision support — not audited accounts.',
    });
    expect(s.monthly).toHaveLength(12);
    expect(s.expensesByCategory).toEqual([
      { category: 'SOFTWARE_SUBSCRIPTIONS', amount: '10000.00', count: 1 },
      { category: 'TRAVEL', amount: '3000.00', count: 1 },
    ]);
    expect(s.revenueByClient[0]).toMatchObject({ clientId: ids.clientTs, invoiced: '107380.60', collected: '50000.00', outstanding: '57380.60' });
    expect(s.projectProfitability).toEqual([
      expect.objectContaining({ projectId: ids.project, contractValue: '200000.00', invoiced: '107380.60', collected: '50000.00', directExpenses: '10000.00', grossProfit: '97380.60', budgetUsedPercent: 20 }),
    ]);
    const bucket = (k: string) => s.agingBuckets.find((x: { key: string }) => x.key === k);
    expect(bucket('current')).toMatchObject({ amount: '57380.60', count: 1 });
    expect(bucket('1_30')).toMatchObject({ amount: '2360.00', count: 1 });
    expect(bucket('90_plus')).toMatchObject({ amount: '0.00', count: 0 });
  });

  it('isolates tenants', async () => {
    await b.as('get', `/api/v1/invoices/${ids.inv1}`).expect(404);
    await b.as('post', `/api/v1/invoices/${ids.inv1}/issue`).expect(404);
    await b.as('patch', `/api/v1/invoices/${ids.inv3}`).send({ notes: 'hack' }).expect(404);
    await b.as('post', `/api/v1/payments/${ids.p1}/refund`).send({}).expect(404);
    await b.as('post', '/api/v1/payments').send({ invoiceId: ids.inv1, amount: 1, method: 'CASH' }).expect(400);
    await b.as('get', `/api/v1/expenses/${ids.e1}`).expect(404);
    await b.as('post', `/api/v1/expenses/${ids.e1}/approve`).expect(404);
    await b.as('post', '/api/v1/invoices').send({ clientId: ids.clientTs, items: [] }).expect(400);
    await b.as('post', '/api/v1/expenses').send({ category: 'OTHER', description: 'x', amount: 1, expenseDate: iso(0), projectId: ids.project }).expect(400);
    expect((await b.as('get', '/api/v1/invoices').expect(200)).body.total).toBe(0);
    expect((await b.as('get', '/api/v1/payments').expect(200)).body.total).toBe(0);
    expect((await b.as('get', '/api/v1/expenses').expect(200)).body.total).toBe(0);
    const sb = await b.as('get', '/api/v1/finance/summary').expect(200);
    expect(sb.body.invoicedRevenue).toBe('0.00');
  });

  it('enforces permissions', async () => {
    await employee.as('get', '/api/v1/invoices').expect(403);
    await employee.as('post', '/api/v1/invoices').send({ clientId: ids.clientTs, items: [] }).expect(403);
    await employee.as('get', '/api/v1/finance/summary').expect(403);
    await employee.as('post', '/api/v1/payments').send({ invoiceId: ids.inv1, amount: 1, method: 'CASH' }).expect(403);
    await financeMgr.as('get', '/api/v1/invoices').expect(200);
  });
});
