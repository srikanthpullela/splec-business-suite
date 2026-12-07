import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { DASHBOARD_WIDGET_IDS } from '@splec/shared';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { EventBus } from '../src/core/events/event-bus';
import { EventsService } from '../src/core/events/events.service';
import { OutboxDispatcher } from '../src/core/events/outbox-dispatcher.service';
import { addDays, todayInTz } from '../src/modules/insights/insights.helpers';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('Insights: dashboard, notifications, audit logs, search (e2e)', () => {
  let app: NestExpressApplication;
  let db: Db;
  let a: TestCompany;
  let b: TestCompany;
  let emp: TestCompany;
  const today = todayInTz('Asia/Kolkata');
  const period = `from=${addDays(today, -30)}&to=${today}`;
  const ids: Record<string, string> = {};

  /** Creates a user with the given system role in the company and logs them in. */
  async function addMember(company: TestCompany, roleKey: string): Promise<TestCompany> {
    const email = `member+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    const user = await db.transaction((tx) =>
      tx.user.create({ data: { email, passwordHash, firstName: 'Eve', lastName: 'Employee', emailVerifiedAt: new Date() } }),
    );
    await db.tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: company.tenantId, key: roleKey } });
        await tx.membership.create({ data: { tenantId: company.tenantId, userId: user.id, roleId: role.id } });
      },
      { tenantId: company.tenantId },
    );
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(Db);
    a = await registerCompany(app);
    b = await registerCompany(app);
    emp = await addMember(a, 'employee');

    await db.tenant(
      async (tx) => {
        const t = a.tenantId;
        const c1 = await tx.client.create({ data: { tenantId: t, name: 'Acme Widgets Pvt Ltd', email: 'acct@acme.test' } });
        await tx.client.create({ data: { tenantId: t, name: 'Dormant Co', status: 'INACTIVE' } });
        const p1 = await tx.project.create({
          data: {
            tenantId: t,
            code: 'WR',
            name: 'Website Revamp',
            clientId: c1.id,
            managerId: a.membershipId,
            status: 'IN_PROGRESS',
            dueDate: d(addDays(today, -3)),
            contractValue: new Prisma.Decimal(100000),
            budget: new Prisma.Decimal(1000),
          },
        });
        await tx.projectMember.create({ data: { tenantId: t, projectId: p1.id, membershipId: emp.membershipId } });
        await tx.project.create({ data: { tenantId: t, code: 'MA', name: 'Mobile App', status: 'COMPLETED', contractValue: new Prisma.Decimal(50000) } });
        await tx.project.create({ data: { tenantId: t, code: 'HO', name: 'Held Over', status: 'ON_HOLD' } });
        await tx.project.create({ data: { tenantId: t, code: 'CX', name: 'Cancelled', status: 'CANCELLED', contractValue: new Prisma.Decimal(99999) } });

        const t12 = await tx.task.create({
          data: { tenantId: t, projectId: p1.id, number: 12, title: 'Build login page', assigneeId: a.membershipId, reporterId: a.membershipId, status: 'TODO', dueDate: d(addDays(today, -1)), estimateHours: new Prisma.Decimal(5) },
        });
        const t13 = await tx.task.create({
          data: { tenantId: t, projectId: p1.id, number: 13, title: 'Fix header overlap', type: 'BUG', status: 'IN_PROGRESS', assigneeId: emp.membershipId, reporterId: a.membershipId },
        });
        await tx.task.create({ data: { tenantId: t, projectId: p1.id, number: 14, title: 'Set up CI', status: 'DONE', completedAt: new Date() } });
        ids.p1 = p1.id;
        ids.t12 = t12.id;
        ids.t13 = t13.id;

        const inv = (number: string, status: 'ISSUED' | 'PAID' | 'DRAFT' | 'CANCELLED', total: number, balance: number) =>
          tx.invoice.create({
            data: {
              tenantId: t,
              number,
              clientId: c1.id,
              projectId: p1.id,
              status,
              issueDate: d(today),
              dueDate: d(addDays(today, 7)),
              subtotal: new Prisma.Decimal(total),
              total: new Prisma.Decimal(total),
              amountPaid: new Prisma.Decimal(total - balance),
              balanceDue: new Prisma.Decimal(balance),
            },
          });
        await inv('INV-0001', 'ISSUED', 11800, 11800);
        const paid = await inv('INV-0002', 'PAID', 5900, 0);
        await inv('INV-0003', 'DRAFT', 1000, 1000);
        await inv('INV-0004', 'CANCELLED', 7000, 0);
        const pay = await tx.payment.create({
          data: { tenantId: t, invoiceId: paid.id, clientId: c1.id, amount: new Prisma.Decimal(5900), status: 'SUCCEEDED', receivedAt: new Date() },
        });
        await tx.payment.create({ data: { tenantId: t, clientId: c1.id, amount: new Prisma.Decimal(100), status: 'FAILED', receivedAt: new Date() } });
        await tx.expense.create({
          data: { tenantId: t, category: 'SOFTWARE_SUBSCRIPTIONS', description: 'Hosting', amount: new Prisma.Decimal(2000), expenseDate: d(today), status: 'APPROVED', projectId: p1.id },
        });
        await tx.expense.create({ data: { tenantId: t, category: 'TRAVEL', description: 'Cab', amount: new Prisma.Decimal(500), expenseDate: d(today), status: 'SUBMITTED' } });
        ids.payment = pay.id;
      },
      { tenantId: a.tenantId },
    );
  });

  afterAll(async () => app.close());

  describe('dashboard summary', () => {
    it('aggregates KPIs for the company', async () => {
      const res = await a.as('get', `/api/v1/dashboard/summary?${period}`).expect(200);
      const k = res.body.kpis;
      expect(res.body.currency).toBe('INR');
      expect(res.body.period).toEqual({ from: addDays(today, -30), to: today });
      expect(k).toMatchObject({
        totalProjects: 4,
        activeProjects: 1,
        completedProjects: 1,
        onHoldProjects: 1,
        delayedProjects: 1,
        totalClients: 2,
        activeClients: 1,
        totalEmployees: 2,
        totalProjectValue: '150000.00',
        invoicedRevenue: '17700.00',
        paymentsReceived: '5900.00',
        outstandingInvoices: '11800.00',
        outstandingInvoicesCount: 1,
        totalExpenses: '2000.00',
        estimatedProfit: '3900.00',
        pendingTasks: 2,
        overdueTasks: 1,
        openBugs: 1,
      });
    });

    it('returns charts and sections', async () => {
      const { body } = await a.as('get', `/api/v1/dashboard/summary?${period}`).expect(200);
      expect(body.charts.monthlyFinance).toHaveLength(12);
      const thisMonth = body.charts.monthlyFinance[11];
      expect(thisMonth).toMatchObject({ month: today.slice(0, 7), invoiced: '17700.00', collected: '5900.00', expenses: '2000.00', profit: '3900.00' });
      expect(body.charts.projectStatusDistribution).toEqual(
        expect.arrayContaining([{ status: 'IN_PROGRESS', count: 1 }, { status: 'COMPLETED', count: 1 }]),
      );
      expect(body.charts.taskCompletionTrend).toHaveLength(8);
      const trend = body.charts.taskCompletionTrend[7];
      expect(trend.created).toBe(3);
      expect(trend.completed).toBe(1);
      expect(body.charts.leadPipeline.length).toBeGreaterThan(0);
      expect(body.charts.projectProfitability[0]).toMatchObject({ code: 'WR', contractValue: '100000.00', invoiced: '17700.00', expenses: '2000.00', margin: '98000.00' });
      const ownerLoad = body.charts.employeeWorkload.find((w: { membershipId: string }) => w.membershipId === a.membershipId);
      expect(ownerLoad).toMatchObject({ openTasks: 1, overdueTasks: 1, estimatedHours: 5 });

      expect(body.sections.activeProjects[0]).toMatchObject({ code: 'WR', progress: 33, isOverdue: true, daysOverdue: 3 });
      expect(body.sections.overdueProjects.map((p: { code: string }) => p.code)).toEqual(['WR']);
      expect(body.sections.myTasks.map((t: { key: string }) => t.key)).toEqual(['WR-12']);
      expect(body.sections.recentlyCompletedTasks.map((t: { key: string }) => t.key)).toEqual(['WR-14']);
      expect(body.sections.outstandingPayments.map((i: { number: string }) => i.number)).toEqual(['INV-0001']);
      expect(body.sections.upcomingInvoices.map((i: { number: string; reason: string }) => [i.number, i.reason])).toEqual(
        expect.arrayContaining([['INV-0001', 'due_soon'], ['INV-0003', 'draft']]),
      );
      expect(body.sections.recentActivity.source).toBe('audit');
      expect(body.sections.alerts.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining(['projects-over-budget']));
      expect(body.onboarding).toMatchObject({ teamInvited: true, clientAdded: true, projectCreated: true, invoiceCreated: true, integrationConnected: false });
    });

    it('isolates tenants: company B sees zeros', async () => {
      const { body } = await b.as('get', `/api/v1/dashboard/summary?${period}`).expect(200);
      expect(body.kpis).toMatchObject({
        totalProjects: 0,
        totalClients: 0,
        totalEmployees: 1,
        invoicedRevenue: '0.00',
        paymentsReceived: '0.00',
        outstandingInvoices: '0.00',
        totalExpenses: '0.00',
        pendingTasks: 0,
      });
      expect(body.sections.activeProjects).toEqual([]);
      expect(body.charts.monthlyFinance.every((m: { invoiced: string }) => m.invoiced === '0.00')).toBe(true);
      expect(body.onboarding.projectCreated).toBe(false);
    });

    it('filters sections by permission for an employee', async () => {
      const { body } = await emp.as('get', `/api/v1/dashboard/summary?${period}`).expect(200);
      expect(body.scope).toMatchObject({ projects: 'assigned', tasks: 'assigned', finance: false });
      expect(body.kpis.invoicedRevenue).toBeNull();
      expect(body.kpis.totalProjectValue).toBeNull();
      expect(body.kpis.totalClients).toBeNull();
      expect(body.kpis.totalProjects).toBe(1);
      expect(body.kpis.pendingTasks).toBe(1);
      expect(body.charts.monthlyFinance).toBeNull();
      expect(body.charts.projectProfitability).toBeNull();
      expect(body.charts.employeeWorkload).toBeNull();
      expect(body.sections.outstandingPayments).toBeNull();
      expect(body.sections.recentActivity.source).toBe('tasks');
      expect(body.sections.myTasks.map((t: { key: string }) => t.key)).toEqual(['WR-13']);
    });

    it('validates the period', async () => {
      await a.as('get', '/api/v1/dashboard/summary?from=2026-05-01&to=2026-01-01').expect(400);
    });
  });

  describe('dashboard layout', () => {
    it('returns the default layout, saves and reloads a custom one', async () => {
      const def = await emp.as('get', '/api/v1/dashboard/layout').expect(200);
      expect(def.body.widgets.map((w: { id: string }) => w.id)).toEqual(DASHBOARD_WIDGET_IDS);
      const custom = [{ id: 'alerts', visible: false }, { id: 'my-tasks', visible: true }];
      await emp.as('put', '/api/v1/dashboard/layout').send({ widgets: custom }).expect(200);
      const res = await emp.as('get', '/api/v1/dashboard/layout').expect(200);
      expect(res.body.widgets.slice(0, 2)).toEqual(custom);
      expect(res.body.widgets).toHaveLength(DASHBOARD_WIDGET_IDS.length);
      // Per-membership: the owner still has the default.
      const owner = await a.as('get', '/api/v1/dashboard/layout').expect(200);
      expect(owner.body.widgets[0].id).toBe(DASHBOARD_WIDGET_IDS[0]);
    });

    it('rejects unknown widgets', async () => {
      await emp.as('put', '/api/v1/dashboard/layout').send({ widgets: [{ id: 'bogus', visible: true }] }).expect(400);
    });
  });

  describe('notifications', () => {
    let notificationId: string;

    it('creates notifications from outbox events', async () => {
      await db.tenant(
        async (tx) => {
          const events = app.get(EventsService);
          await events.publish(tx, 'task.assigned', { taskId: ids.t13!, key: 'WR-13', assigneeMembershipId: emp.membershipId, actorMembershipId: a.membershipId }, { tenantId: a.tenantId });
          await events.publish(tx, 'payment.received', { paymentId: ids.payment! }, { tenantId: a.tenantId });
        },
        { tenantId: a.tenantId },
      );
      await app.get(OutboxDispatcher).drain();

      const list = await emp.as('get', '/api/v1/notifications').expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0]).toMatchObject({ type: 'task.assigned', title: 'You were assigned WR-13: Fix header overlap', link: `/tasks?task=${ids.t13}`, readAt: null });
      notificationId = list.body.items[0].id;

      const owner = await a.as('get', '/api/v1/notifications?unreadOnly=true').expect(200);
      expect(owner.body.items.map((n: { title: string }) => n.title)).toContain('Payment of ₹5,900.00 received for INV-0002');
      expect(owner.body.items.some((n: { type: string }) => n.type === 'task.assigned')).toBe(false);
    });

    it('is idempotent per event', async () => {
      const outbox = await db.tenant((tx) => tx.outboxEvent.findFirstOrThrow({ where: { tenantId: a.tenantId, type: 'task.assigned' } }), { tenantId: a.tenantId });
      await app.get(EventBus).dispatch({
        id: outbox.id,
        type: 'task.assigned',
        tenantId: a.tenantId,
        occurredAt: outbox.createdAt.toISOString(),
        actorUserId: null,
        data: outbox.payload as Record<string, unknown>,
      });
      const count = await emp.as('get', '/api/v1/notifications/unread-count').expect(200);
      expect(count.body).toEqual({ count: 1 });
    });

    it('only the recipient can read or delete a notification', async () => {
      await a.as('post', `/api/v1/notifications/${notificationId}/read`).expect(404);
      await a.as('delete', `/api/v1/notifications/${notificationId}`).expect(404);
      await b.as('post', `/api/v1/notifications/${notificationId}/read`).expect(404);

      const read = await emp.as('post', `/api/v1/notifications/${notificationId}/read`).expect(200);
      expect(read.body.readAt).toBeTruthy();
      expect((await emp.as('get', '/api/v1/notifications/unread-count').expect(200)).body.count).toBe(0);
      expect((await emp.as('get', '/api/v1/notifications?unreadOnly=true').expect(200)).body.total).toBe(0);
    });

    it('marks all read and deletes', async () => {
      const res = await a.as('post', '/api/v1/notifications/read-all').expect(200);
      expect(res.body.updated).toBeGreaterThan(0);
      expect((await a.as('get', '/api/v1/notifications/unread-count').expect(200)).body.count).toBe(0);
      await emp.as('delete', `/api/v1/notifications/${notificationId}`).expect(204);
      expect((await emp.as('get', '/api/v1/notifications').expect(200)).body.total).toBe(0);
    });
  });

  describe('audit logs', () => {
    it('lists the company audit trail with filters', async () => {
      const res = await a.as('get', '/api/v1/audit-logs?entityType=tenant').expect(200);
      expect(res.body.items.map((l: { action: string }) => l.action)).toContain('company.created');
      expect(res.body.items.every((l: { entityType: string }) => l.entityType === 'tenant')).toBe(true);
      const filters = await a.as('get', '/api/v1/audit-logs/filters').expect(200);
      expect(filters.body.entityTypes).toContain('tenant');
      expect(filters.body.actions).toContain('company.created');
      const none = await a.as('get', '/api/v1/audit-logs?q=zzz-no-match-zzz').expect(200);
      expect(none.body.total).toBe(0);
    });

    it('never shows another company’s entries', async () => {
      const res = await b.as('get', '/api/v1/audit-logs?pageSize=100').expect(200);
      const entityIds = res.body.items.map((l: { entityId: string }) => l.entityId);
      expect(entityIds).not.toContain(a.tenantId);
    });

    it('requires audit.view', async () => {
      await emp.as('get', '/api/v1/audit-logs').expect(403);
      await emp.as('get', '/api/v1/audit-logs/filters').expect(403);
    });
  });

  describe('global search', () => {
    it('finds a task by key first', async () => {
      const res = await a.as('get', '/api/v1/search?q=wr-12').expect(200);
      expect(res.body.results[0]).toMatchObject({ type: 'task', id: ids.t12, url: `/tasks?task=${ids.t12}` });
      expect(res.body.results[0].title).toMatch(/^WR-12 /);
    });

    it('searches clients, projects and invoices', async () => {
      const res = await a.as('get', '/api/v1/search?q=acme').expect(200);
      const types = res.body.results.map((r: { type: string }) => r.type);
      expect(types).toEqual(expect.arrayContaining(['client', 'project', 'invoice']));
    });

    it('never returns other tenants’ rows', async () => {
      expect((await b.as('get', '/api/v1/search?q=acme').expect(200)).body.results).toEqual([]);
      expect((await b.as('get', '/api/v1/search?q=WR-12').expect(200)).body.results).toEqual([]);
    });

    it('respects task visibility and permissions', async () => {
      const res = await emp.as('get', '/api/v1/search?q=WR-1').expect(200);
      const types = new Set(res.body.results.map((r: { type: string }) => r.type));
      expect(types.has('client')).toBe(false);
      expect(types.has('invoice')).toBe(false);
      const own = await emp.as('get', '/api/v1/search?q=WR-13').expect(200);
      expect(own.body.results[0]).toMatchObject({ type: 'task', id: ids.t13 });
      const hidden = await emp.as('get', '/api/v1/search?q=WR-12').expect(200);
      expect(hidden.body.results.some((r: { id: string }) => r.id === ids.t12)).toBe(false);
    });

    it('requires at least 2 characters', async () => {
      await a.as('get', '/api/v1/search?q=a').expect(400);
    });
  });
});
