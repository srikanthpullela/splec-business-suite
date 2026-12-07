import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { DomainEventType } from '@splec/shared';
import { Db } from '../src/core/db/db.service';
import { EventBus } from '../src/core/events/event-bus';
import { createTestApp, registerCompany, type TestCompany } from './helpers';

const CLIENT_PASSWORD = 'Cl1entPortalPass!';

type Method = 'get' | 'post' | 'patch' | 'delete';

interface PortalUser {
  email: string;
  token: string;
  membershipId: string;
}

describe('Client portal (e2e)', () => {
  let app: NestExpressApplication;
  let db: Db;
  let a: TestCompany;
  let b: TestCompany;
  let acmeUser: PortalUser;
  let globexUser: PortalUser;
  const ids: Record<string, string> = {};
  const server = () => app.getHttpServer();
  const as = (token: string, method: Method, url: string) => request(server())[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
  const staff = (method: Method, url: string) => a.as(method, `/api/v1${url}`);
  const tokenOf = (inviteUrl: string) => inviteUrl.split('/invite/')[1]!;
  const items = [{ description: 'Website build — phase 1', quantity: 1, unitPrice: 10000 }];

  async function invoice(clientId: string, opts: { issue?: boolean; cancel?: boolean } = {}) {
    const res = await staff('post', '/invoices').send({ clientId, items }).expect(201);
    if (opts.issue) await staff('post', `/invoices/${res.body.id}/issue`).expect(200);
    if (opts.cancel) await staff('post', `/invoices/${res.body.id}/cancel`).expect(200);
    return res.body.id as string;
  }

  async function acceptAsNewUser(inviteUrl: string, email: string, firstName: string): Promise<PortalUser> {
    const accepted = await request(server())
      .post(`/api/v1/invitations/token/${tokenOf(inviteUrl)}/accept`)
      .send({ firstName, lastName: 'Client', password: CLIENT_PASSWORD })
      .expect(200);
    const me = await as(accepted.body.accessToken, 'get', '/auth/me').expect(200);
    return { email, token: accepted.body.accessToken, membershipId: me.body.membership.id };
  }

  /** Replays this tenant's outbox events of the given types through the in-process bus (handlers are idempotent). */
  async function dispatch(tenantId: string, types: DomainEventType[], since: Date) {
    const rows = await db.tenant(
      (tx) => tx.outboxEvent.findMany({ where: { tenantId, type: { in: types }, createdAt: { gte: since } }, orderBy: { createdAt: 'asc' } }),
      { tenantId },
    );
    for (const r of rows) {
      await app.get(EventBus).dispatch({
        id: r.id,
        type: r.type as DomainEventType,
        tenantId,
        occurredAt: r.createdAt.toISOString(),
        actorUserId: r.actorUserId,
        data: r.payload as Record<string, unknown>,
      });
    }
    // Keep other test processes' outbox drains away from these events.
    await db.system('test: mark replayed events processed', (tx) =>
      tx.outboxEvent.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: 'PROCESSED', processedAt: new Date() } }),
    );
  }

  const notificationsOf = async (token: string) =>
    (await as(token, 'get', '/notifications?pageSize=100').expect(200)).body.items as { type: string; title: string; body: string | null; link: string | null }[];

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(Db);
    a = await registerCompany(app);
    b = await registerCompany(app);

    ids.acme = (await staff('post', '/clients').send({ name: 'Acme Corp', email: 'accounts@acme.test' }).expect(201)).body.id;
    ids.globex = (await staff('post', '/clients').send({ name: 'Globex Inc' }).expect(201)).body.id;
    await staff('post', `/clients/${ids.acme}/contacts`).send({ name: 'Asha Rao', email: `asha+${randomUUID().slice(0, 8)}@acme.test`, isPrimary: true }).expect(201);

    ids.pVisible = (await staff('post', '/projects').send({ name: 'Acme Website', clientId: ids.acme, clientPortalVisible: true, budget: 900000 }).expect(201)).body.id;
    ids.pHidden = (await staff('post', '/projects').send({ name: 'Acme Internal R&D', clientId: ids.acme }).expect(201)).body.id;
    ids.pGlobex = (await staff('post', '/projects').send({ name: 'Globex App', clientId: ids.globex, clientPortalVisible: true }).expect(201)).body.id;
    ids.pNoClient = (await staff('post', '/projects').send({ name: 'Internal Tooling' }).expect(201)).body.id;

    ids.msDesign = (await staff('post', `/projects/${ids.pVisible}/milestones`).send({ name: 'Design sign-off', dueDate: '2099-01-15' }).expect(201)).body.id;
    ids.msLaunch = (await staff('post', `/projects/${ids.pVisible}/milestones`).send({ name: 'Launch', dueDate: '2099-03-01' }).expect(201)).body.id;

    const task = async (projectId: string, title: string, extra: Record<string, unknown> = {}) =>
      (await staff('post', '/tasks').send({ projectId, title, ...extra }).expect(201)).body.id as string;
    ids.tShared = await task(ids.pVisible, 'Homepage design', { milestoneId: ids.msDesign, estimateHours: 12, description: 'Internal notes: reuse the old grid' });
    ids.tInternal = await task(ids.pVisible, 'Refactor build pipeline', { description: 'SECRET-DESCRIPTION' });
    ids.tHiddenProject = await task(ids.pHidden, 'R&D spike');
    ids.tGlobex = await task(ids.pGlobex, 'Globex login screen');
    for (const t of [ids.tShared, ids.tHiddenProject, ids.tGlobex]) {
      const res = await staff('patch', `/portal-admin/tasks/${t}`).send({ clientVisible: true }).expect(200);
      expect(res.body.clientVisible).toBe(true);
    }
    await staff('post', `/tasks/${ids.tShared}/comments`).send({ body: 'INTERNAL-ONLY: client is slow to approve' }).expect(201);
    await staff('post', `/portal-admin/tasks/${ids.tShared}/comments`).send({ body: 'We will share the first draft on Friday.' }).expect(201);

    ids.invDraft = await invoice(ids.acme);
    ids.invIssued = await invoice(ids.acme, { issue: true });
    ids.invCancelled = await invoice(ids.acme, { issue: true, cancel: true });
    ids.invGlobex = await invoice(ids.globex, { issue: true });
    await staff('post', '/payments').send({ invoiceId: ids.invIssued, amount: 1000, method: 'UPI', reference: 'UPI-REF-1' }).expect(201);

    const globexEmail = `ops+${randomUUID().slice(0, 8)}@globex.test`;
    const inv = await staff('post', `/clients/${ids.globex}/portal-users`).send({ email: globexEmail }).expect(201);
    globexUser = await acceptAsNewUser(inv.body.inviteUrl, globexEmail, 'Gina');
  });

  afterAll(async () => {
    // Don't leave this suite's events for other suites' outbox drains.
    if (a && b) {
      await db.system('test: retire portal suite outbox events', (tx) =>
        tx.outboxEvent.updateMany({ where: { tenantId: { in: [a.tenantId, b.tenantId] }, status: 'PENDING' }, data: { status: 'PROCESSED', processedAt: new Date() } }),
      );
    }
    await app.close();
  });

  describe('invitations & access', () => {
    it('invites a client user who accepts and gets portal-only access', async () => {
      const list0 = await staff('get', `/clients/${ids.acme}/portal-users`).expect(200);
      const contact = list0.body.contacts[0];
      expect(contact).toMatchObject({ name: 'Asha Rao', isPrimary: true, portalStatus: null });

      const res = await staff('post', `/clients/${ids.acme}/portal-users`).send({ email: contact.email, name: 'Asha' }).expect(201);
      expect(res.body.inviteUrl).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
      expect(res.body.emailSent).toBe(false);
      expect(res.body.invitation).toMatchObject({ email: contact.email, status: 'PENDING' });
      expect(JSON.stringify(res.body)).not.toContain('tokenHash');
      const dup = await staff('post', `/clients/${ids.acme}/portal-users`).send({ email: contact.email }).expect(409);
      expect(dup.body.code).toBe('INVITATION_PENDING');
      const mid = await staff('get', `/clients/${ids.acme}/portal-users`).expect(200);
      expect(mid.body.invitations).toHaveLength(1);
      expect(mid.body.contacts[0].portalStatus).toBe('INVITED');

      const lookup = await request(server()).get(`/api/v1/invitations/token/${tokenOf(res.body.inviteUrl)}`).expect(200);
      expect(lookup.body.roleName).toBe('Client');
      acmeUser = await acceptAsNewUser(res.body.inviteUrl, contact.email, 'Asha');

      const rows = await db.tenant(
        async (tx) => ({
          access: await tx.clientPortalAccess.findUnique({ where: { membershipId: acmeUser.membershipId } }),
          profile: await tx.employeeProfile.findUnique({ where: { membershipId: acmeUser.membershipId } }),
        }),
        { tenantId: a.tenantId },
      );
      expect(rows.access).toMatchObject({ clientId: ids.acme, tenantId: a.tenantId });
      expect(rows.profile).toBeNull();

      // The client signs in with the password they chose.
      const login = await request(server()).post('/api/v1/auth/login').send({ email: contact.email, password: CLIENT_PASSWORD }).expect(200);
      expect(login.body.mfaRequired).toBe(false);
      acmeUser.token = login.body.accessToken;
      const session = await as(acmeUser.token, 'get', '/auth/me').expect(200);
      expect(session.body.permissions).toEqual(['portal.access']);
      expect(session.body.membership.roleKey).toBe('client');

      const me = await as(acmeUser.token, 'get', '/portal/me').expect(200);
      expect(me.body).toMatchObject({
        client: { id: ids.acme, name: 'Acme Corp' },
        user: { firstName: 'Asha', email: contact.email },
        counts: { activeProjects: 1, unpaidInvoices: 1, openRequests: 0 },
      });
      expect(me.body.company.name).toBeTruthy();
      expect(me.body.outstanding).toEqual([{ currency: 'INR', amount: '10800.00' }]);

      const after = await staff('get', `/clients/${ids.acme}/portal-users`).expect(200);
      expect(after.body.users).toEqual([expect.objectContaining({ membershipId: acmeUser.membershipId, email: contact.email, status: 'ACTIVE' })]);
      expect(after.body.invitations).toHaveLength(0);
      expect(after.body.contacts[0].portalStatus).toBe('USER');
      expect((await staff('post', `/clients/${ids.acme}/portal-users`).send({ email: contact.email }).expect(409)).body.code).toBe('ALREADY_PORTAL_USER');
      expect((await staff('post', `/clients/${ids.acme}/portal-users`).send({ email: globexUser.email }).expect(409)).body.code).toBe('PORTAL_USER_OTHER_CLIENT');
      expect((await staff('post', `/clients/${ids.acme}/portal-users`).send({ email: a.email }).expect(409)).body.code).toBe('ALREADY_MEMBER');
    });

    it('lets staff revoke and resend pending invitations', async () => {
      const email = `cfo+${randomUUID().slice(0, 8)}@acme.test`;
      const res = await staff('post', `/clients/${ids.acme}/portal-users`).send({ email }).expect(201);
      const resent = await staff('post', `/clients/${ids.acme}/portal-invitations/${res.body.invitation.id}/resend`).expect(200);
      expect(resent.body.inviteUrl).not.toBe(res.body.inviteUrl);
      await request(server()).get(`/api/v1/invitations/token/${tokenOf(res.body.inviteUrl)}`).expect(404);
      await staff('delete', `/clients/${ids.globex}/portal-invitations/${res.body.invitation.id}`).expect(404);
      await staff('delete', `/clients/${ids.acme}/portal-invitations/${res.body.invitation.id}`).expect(204);
      await request(server()).get(`/api/v1/invitations/token/${tokenOf(resent.body.inviteUrl)}`).expect(410);
    });

    it('keeps client users out of every staff endpoint', async () => {
      for (const url of ['/projects', '/invoices', '/clients', '/tasks', '/dashboard/summary', '/payments', '/employees', '/quotations', '/sprints', `/tasks/${ids.tShared}`, `/invoices/${ids.invIssued}`, `/clients/${ids.acme}`]) {
        await as(acmeUser.token, 'get', url).expect(403);
      }
      await as(acmeUser.token, 'get', `/clients/${ids.acme}/portal-users`).expect(403);
      await as(acmeUser.token, 'get', '/portal-admin/clients').expect(403);
      await as(acmeUser.token, 'patch', `/portal-admin/tasks/${ids.tInternal}`).send({ clientVisible: true }).expect(403);
      await as(acmeUser.token, 'post', `/tasks/${ids.tShared}/comments`).send({ body: 'hi' }).expect(403);
      const search = await as(acmeUser.token, 'get', '/search?q=Acme').expect(200);
      expect(search.body.results).toEqual([]);
      // Staff are not portal users.
      await staff('get', '/portal/me').expect(403);
    });
  });

  describe('projects & deliverables', () => {
    it('lists only shared projects with client-safe fields', async () => {
      const res = await as(acmeUser.token, 'get', '/portal/projects').expect(200);
      expect(res.body.map((p: { id: string }) => p.id)).toEqual([ids.pVisible]);
      expect(res.body[0]).toMatchObject({ name: 'Acme Website', status: 'PLANNING', progress: 0, nextMilestone: { name: 'Design sign-off' }, deliverableCounts: { total: 1, done: 0 }, managerName: 'Test' });
      const json = JSON.stringify(res.body);
      expect(json).not.toContain('900000');
      expect(json).not.toContain('@example.com');
      await as(acmeUser.token, 'get', `/portal/projects/${ids.pHidden}`).expect(404);
      await as(acmeUser.token, 'get', `/portal/projects/${ids.pGlobex}`).expect(404);
    });

    it('shows milestones and client-visible deliverables only', async () => {
      const res = await as(acmeUser.token, 'get', `/portal/projects/${ids.pVisible}`).expect(200);
      expect(res.body.milestones.map((m: { name: string }) => m.name)).toEqual(['Design sign-off', 'Launch']);
      expect(res.body.milestones[0].deliverables).toEqual({ total: 1, done: 0 });
      expect(res.body.deliverables).toEqual([expect.objectContaining({ id: ids.tShared, title: 'Homepage design', status: 'TODO', assigneeName: null, commentCount: 1 })]);
      const json = JSON.stringify(res.body);
      for (const secret of ['Refactor build pipeline', 'SECRET-DESCRIPTION', 'estimate', 'INTERNAL-ONLY', 'Internal notes']) expect(json).not.toContain(secret);
      for (const t of [ids.tInternal, ids.tHiddenProject, ids.tGlobex]) await as(acmeUser.token, 'get', `/portal/tasks/${t}`).expect(404);
    });

    it('hides internal comments and shares client messages with the team', async () => {
      const task = await as(acmeUser.token, 'get', `/portal/tasks/${ids.tShared}`).expect(200);
      expect(task.body).toMatchObject({ isRequest: false, description: null, priority: null });
      expect(task.body.comments).toEqual([
        expect.objectContaining({ body: 'We will share the first draft on Friday.', author: { name: 'Test', kind: 'TEAM' }, isMine: false }),
      ]);
      expect(JSON.stringify(task.body)).not.toContain('INTERNAL-ONLY');

      const since = new Date();
      const posted = await as(acmeUser.token, 'post', `/portal/tasks/${ids.tShared}/comments`).send({ body: 'Looks great — thank you!' }).expect(201);
      expect(posted.body).toMatchObject({ isMine: true, author: { kind: 'CLIENT', name: 'Asha Client' } });
      const stored = await db.tenant((tx) => tx.taskComment.findUniqueOrThrow({ where: { id: posted.body.id } }), { tenantId: a.tenantId });
      expect(stored).toMatchObject({ isInternal: false, authorId: acmeUser.membershipId });

      const staffView = await staff('get', `/tasks/${ids.tShared}/comments`).expect(200);
      expect(staffView.body.map((c: { body: string }) => c.body)).toEqual(expect.arrayContaining(['Looks great — thank you!', 'INTERNAL-ONLY: client is slow to approve']));
      const thread = await staff('get', `/portal-admin/tasks/${ids.tShared}/comments`).expect(200);
      expect(thread.body.map((c: { body: string; author: { kind: string } }) => [c.body, c.author.kind])).toEqual([
        ['We will share the first draft on Friday.', 'TEAM'],
        ['Looks great — thank you!', 'CLIENT'],
      ]);

      const ownerInbox = await notificationsOf(a.token);
      expect(ownerInbox).toContainEqual(expect.objectContaining({ type: 'portal.comment_added', link: `/tasks?task=${ids.tShared}` }));
      const events = await db.tenant((tx) => tx.outboxEvent.findMany({ where: { tenantId: a.tenantId, type: 'portal.comment_added', createdAt: { gte: since } } }), { tenantId: a.tenantId });
      expect(events).toHaveLength(1);

      await as(acmeUser.token, 'post', `/portal/tasks/${ids.tInternal}/comments`).send({ body: 'sneaky' }).expect(404);
      await as(acmeUser.token, 'post', `/portal/tasks/${ids.tShared}/comments`).send({ body: '   ' }).expect(400);
    });

    it('turns support requests into SUPPORT tasks for the team', async () => {
      const res = await as(acmeUser.token, 'post', '/portal/support')
        .send({ projectId: ids.pVisible, title: 'Contact form is broken', description: 'Submitting the form shows an error page.', priority: 'HIGH' })
        .expect(201);
      ids.tSupport = res.body.id;
      expect(res.body).toMatchObject({ status: 'TODO', priority: 'HIGH', project: { id: ids.pVisible }, requestedBy: { isMe: true } });
      for (const projectId of [ids.pHidden, ids.pGlobex, ids.pNoClient]) {
        await as(acmeUser.token, 'post', '/portal/support').send({ projectId, title: 'Nope', description: 'Should not be allowed here' }).expect(400);
      }

      const list = await as(acmeUser.token, 'get', '/portal/support?status=open').expect(200);
      expect(list.body).toMatchObject({ total: 1, items: [expect.objectContaining({ id: ids.tSupport, key: res.body.key })] });
      const detail = await as(acmeUser.token, 'get', `/portal/tasks/${ids.tSupport}`).expect(200);
      expect(detail.body).toMatchObject({ isRequest: true, description: 'Submitting the form shows an error page.', priority: 'HIGH' });

      const teamView = await staff('get', `/tasks/${ids.tSupport}`).expect(200);
      expect(teamView.body).toMatchObject({ type: 'SUPPORT', status: 'TODO', priority: 'HIGH', reporter: { membershipId: acmeUser.membershipId } });
      expect((await notificationsOf(a.token)).some((n) => n.type === 'portal.support_requested' && n.link === `/tasks?task=${ids.tSupport}`)).toBe(true);
      const me = await as(acmeUser.token, 'get', '/portal/me').expect(200);
      expect(me.body.counts.openRequests).toBe(1);
      expect((await as(globexUser.token, 'get', '/portal/support').expect(200)).body.total).toBe(0);
    });
  });

  describe('invoices & payments', () => {
    it('shows issued invoices of this client only', async () => {
      const res = await as(acmeUser.token, 'get', '/portal/invoices').expect(200);
      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([ids.invIssued]);
      expect(res.body.items[0]).toMatchObject({ status: 'PARTIALLY_PAID', total: '11800.00', amountPaid: '1000.00', balanceDue: '10800.00', isOverdue: false });
      expect((await as(acmeUser.token, 'get', '/portal/invoices?status=paid').expect(200)).body.total).toBe(0);
      expect((await as(acmeUser.token, 'get', '/portal/invoices?status=open').expect(200)).body.total).toBe(1);
      for (const id of [ids.invDraft, ids.invCancelled, ids.invGlobex]) await as(acmeUser.token, 'get', `/portal/invoices/${id}`).expect(404);
      await as(acmeUser.token, 'post', `/portal/invoices/${ids.invGlobex}/pay-link`).expect(404);
    });

    it('returns the invoice document and payment history', async () => {
      const res = await as(acmeUser.token, 'get', `/portal/invoices/${ids.invIssued}`).expect(200);
      expect(res.body).toMatchObject({ taxMode: 'INTRA_STATE', taxableAmount: '10000.00', taxTotal: '1800.00', canPay: true, buyer: { name: 'Acme Corp' } });
      expect(res.body.items).toEqual([expect.objectContaining({ description: 'Website build — phase 1', total: '11800.00' })]);
      expect(res.body.payments).toEqual([expect.objectContaining({ amount: '1000.00', method: 'UPI', status: 'SUCCEEDED', reference: 'UPI-REF-1' })]);
      const payments = await as(acmeUser.token, 'get', '/portal/payments').expect(200);
      expect(payments.body.items).toEqual([expect.objectContaining({ amount: '1000.00', invoice: { id: ids.invIssued, number: res.body.number } })]);
      expect(payments.body.items[0].receiptNumber).toBeTruthy();
      expect((await as(globexUser.token, 'get', '/portal/payments').expect(200)).body.total).toBe(0);
    });
  });

  describe('isolation', () => {
    it('client B of the same company cannot read client A data', async () => {
      const projects = await as(globexUser.token, 'get', '/portal/projects').expect(200);
      expect(projects.body.map((p: { id: string }) => p.id)).toEqual([ids.pGlobex]);
      await as(globexUser.token, 'get', `/portal/projects/${ids.pVisible}`).expect(404);
      await as(globexUser.token, 'get', `/portal/tasks/${ids.tShared}`).expect(404);
      await as(globexUser.token, 'get', `/portal/invoices/${ids.invIssued}`).expect(404);
      await as(globexUser.token, 'post', `/portal/tasks/${ids.tShared}/comments`).send({ body: 'hello' }).expect(404);
      const invoices = await as(globexUser.token, 'get', '/portal/invoices').expect(200);
      expect(invoices.body.items.map((i: { id: string }) => i.id)).toEqual([ids.invGlobex]);
      const activity = await as(globexUser.token, 'get', '/portal/activity').expect(200);
      expect(JSON.stringify(activity.body)).not.toContain('Acme');
    });

    it('another company cannot read or manage this company’s portal', async () => {
      await b.as('get', `/api/v1/clients/${ids.acme}/portal-users`).expect(404);
      await b.as('post', `/api/v1/clients/${ids.acme}/portal-users`).send({ email: 'x@acme.test' }).expect(404);
      await b.as('delete', `/api/v1/clients/${ids.acme}/portal-users/${acmeUser.membershipId}`).expect(404);
      await b.as('patch', `/api/v1/portal-admin/projects/${ids.pVisible}`).send({ clientPortalVisible: false }).expect(404);
      await b.as('patch', `/api/v1/portal-admin/tasks/${ids.tShared}`).send({ clientVisible: false }).expect(404);
      await b.as('get', `/api/v1/portal-admin/tasks/${ids.tShared}/comments`).expect(404);
      expect((await b.as('get', '/api/v1/portal-admin/clients').expect(200)).body).toEqual([]);
      const switched = await as(acmeUser.token, 'post', '/auth/switch-tenant').send({ tenantId: b.tenantId });
      expect(switched.status).toBeGreaterThanOrEqual(400);
      expect(switched.body.accessToken).toBeUndefined();
    });
  });

  describe('visibility controls', () => {
    it('lets staff hide and re-share projects and tasks', async () => {
      const projects = await staff('get', `/portal-admin/projects?clientId=${ids.acme}`).expect(200);
      expect(projects.body.map((p: { id: string; clientPortalVisible: boolean }) => [p.id, p.clientPortalVisible]).sort()).toEqual(
        [
          [ids.pVisible, true],
          [ids.pHidden, false],
        ].sort(),
      );
      expect(projects.body.find((p: { id: string }) => p.id === ids.pVisible)).toMatchObject({ canManage: true, clientVisibleTasks: 2 });

      await staff('patch', `/portal-admin/projects/${ids.pVisible}`).send({ clientPortalVisible: false }).expect(200);
      expect((await as(acmeUser.token, 'get', '/portal/projects').expect(200)).body).toEqual([]);
      await as(acmeUser.token, 'get', `/portal/tasks/${ids.tShared}`).expect(404);
      await staff('patch', `/portal-admin/projects/${ids.pVisible}`).send({ clientPortalVisible: true }).expect(200);

      await staff('patch', `/portal-admin/tasks/${ids.tShared}`).send({ clientVisible: false }).expect(200);
      await as(acmeUser.token, 'get', `/portal/tasks/${ids.tShared}`).expect(404);
      const meta = await staff('get', `/portal-admin/tasks/${ids.tShared}`).expect(200);
      expect(meta.body).toMatchObject({ clientVisible: false, client: { id: ids.acme }, portalUsers: 1, project: { clientPortalVisible: true } });
      await staff('post', `/portal-admin/tasks/${ids.tShared}/comments`).send({ body: 'Not shared' }).expect(409);
      await staff('patch', `/portal-admin/tasks/${ids.tShared}`).send({ clientVisible: true }).expect(200);
      const history = await staff('get', `/tasks/${ids.tShared}/activity`).expect(200);
      expect(JSON.stringify(history.body)).toContain('client visibility');

      const noClientTask = (await staff('post', '/tasks').send({ projectId: ids.pNoClient, title: 'Tooling' }).expect(201)).body.id;
      expect((await staff('patch', `/portal-admin/tasks/${noClientTask}`).send({ clientVisible: true }).expect(400)).body.code).toBe('PROJECT_HAS_NO_CLIENT');
      expect((await staff('patch', `/portal-admin/projects/${ids.pNoClient}`).send({ clientPortalVisible: true }).expect(400)).body.code).toBe('PROJECT_HAS_NO_CLIENT');

      const clients = await staff('get', '/portal-admin/clients').expect(200);
      expect(clients.body.find((c: { id: string }) => c.id === ids.acme)).toMatchObject({ activeUsers: 1, visibleProjects: 1, totalProjects: 2 });
    });
  });

  describe('notifications', () => {
    it('notifies client users about invoices, milestones and completed deliverables — never internal updates', async () => {
      const since = new Date(Date.now() - 1000);
      const newInvoice = await invoice(ids.acme, { issue: true });
      await staff('patch', `/milestones/${ids.msDesign}`).send({ status: 'COMPLETED' }).expect(200);
      await staff('patch', `/tasks/${ids.tShared}`).send({ status: 'DONE' }).expect(200);
      await staff('patch', `/tasks/${ids.tSupport}`).send({ assigneeId: a.membershipId }).expect(200);
      await staff('post', `/tasks/${ids.tSupport}/comments`).send({ body: 'INTERNAL-ONLY: root cause is our CDN' }).expect(201);
      await dispatch(a.tenantId, ['invoice.issued', 'milestone.completed', 'task.status_changed', 'task.completed', 'task.commented', 'task.assigned'], since);
      // Delivery is at-least-once: replaying must not duplicate anything.
      await dispatch(a.tenantId, ['invoice.issued', 'milestone.completed', 'task.status_changed', 'task.completed', 'task.commented'], since);

      const inbox = await notificationsOf(acmeUser.token);
      expect(inbox).toContainEqual(expect.objectContaining({ type: 'portal.invoice_issued', link: `/portal/invoices/${newInvoice}` }));
      expect(inbox).toContainEqual(expect.objectContaining({ type: 'portal.milestone_completed', title: 'Milestone completed: Design sign-off', link: `/portal/projects/${ids.pVisible}` }));
      expect(inbox.filter((n) => n.type === 'portal.task_completed')).toEqual([
        expect.objectContaining({ link: `/portal/projects/${ids.pVisible}?task=${ids.tShared}` }),
      ]);
      expect(inbox.filter((n) => n.link === `/portal/invoices/${newInvoice}`)).toHaveLength(1);
      expect(inbox.every((n) => n.type.startsWith('portal.'))).toBe(true);
      expect(JSON.stringify(inbox)).not.toContain('INTERNAL-ONLY');
      expect((await as(acmeUser.token, 'get', '/notifications/unread-count').expect(200)).body.count).toBeGreaterThanOrEqual(3);

      // Client B only ever hears about its own records.
      const globexInbox = await notificationsOf(globexUser.token);
      expect(globexInbox.every((n) => n.type.startsWith('portal.'))).toBe(true);
      for (const id of [ids.pVisible, ids.tShared, ids.tSupport, newInvoice, ids.invIssued]) expect(JSON.stringify(globexInbox)).not.toContain(id);
      const project = await as(acmeUser.token, 'get', `/portal/projects/${ids.pVisible}`).expect(200);
      expect(project.body.activity.map((x: { kind: string }) => x.kind)).toEqual(expect.arrayContaining(['MILESTONE_COMPLETED', 'TASK_STATUS', 'COMMENT']));
      expect(JSON.stringify(project.body.activity)).not.toContain('INTERNAL-ONLY');
    });
  });

  describe('quotations, payment links & documents', () => {
    it('lets the client review, download and accept a sent quotation', async () => {
      const since = new Date(Date.now() - 1000);
      const quote = (await staff('post', '/quotations').send({ title: 'Website phase 2', clientId: ids.acme, items }).expect(201)).body.id as string;
      await staff('post', `/quotations/${quote}/send`).send({}).expect(200);
      const globexQuote = (await staff('post', '/quotations').send({ title: 'Globex retainer', clientId: ids.globex, items }).expect(201)).body.id as string;
      await staff('post', `/quotations/${globexQuote}/send`).send({}).expect(200);
      const draftQuote = (await staff('post', '/quotations').send({ title: 'Unsent idea', clientId: ids.acme, items }).expect(201)).body.id as string;

      const me = await as(acmeUser.token, 'get', '/portal/me').expect(200);
      expect(me.body.features).toEqual({ quotes: true, onlinePayments: true });
      expect(me.body.counts.pendingQuotes).toBe(1);
      const list = await as(acmeUser.token, 'get', '/portal/quotations').expect(200);
      expect(list.body.map((q: { id: string }) => q.id)).toEqual([quote]);
      expect(list.body[0]).toMatchObject({ status: 'SENT', canRespond: true, title: 'Website phase 2' });
      for (const id of [draftQuote, globexQuote]) await as(acmeUser.token, 'get', `/portal/quotations/${id}`).expect(404);
      await as(globexUser.token, 'get', `/portal/quotations/${quote}`).expect(404);
      await as(globexUser.token, 'get', `/portal/quotations/${quote}/pdf`).expect(404);
      await as(globexUser.token, 'post', `/portal/quotations/${quote}/respond`).send({ decision: 'ACCEPT', name: 'Gina Client' }).expect(404);

      const detail = await as(acmeUser.token, 'get', `/portal/quotations/${quote}`).expect(200);
      expect(detail.body).toMatchObject({ canRespond: true, quotation: { title: 'Website phase 2', total: '11800.00' } });
      const pdf = await as(acmeUser.token, 'get', `/portal/quotations/${quote}/pdf`).expect(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');

      await dispatch(a.tenantId, ['quotation.sent'], since);
      expect(await notificationsOf(acmeUser.token)).toContainEqual(expect.objectContaining({ type: 'portal.quotation_sent', link: `/portal/quotes/${quote}` }));
      expect(JSON.stringify(await notificationsOf(globexUser.token))).not.toContain(quote);

      const accepted = await as(acmeUser.token, 'post', `/portal/quotations/${quote}/respond`).send({ decision: 'ACCEPT', name: 'Asha Client' }).expect(200);
      expect(accepted.body).toMatchObject({ canRespond: false, quotation: { status: 'ACCEPTED', respondedByName: 'Asha Client' } });
      const again = await as(acmeUser.token, 'post', `/portal/quotations/${quote}/respond`).send({ decision: 'REJECT', reason: 'Changed my mind' });
      expect(again.status).toBeGreaterThanOrEqual(400);
      expect((await staff('get', `/quotations/${quote}`).expect(200)).body.status).toBe('ACCEPTED');
    });

    it('creates payment links and PDFs only for this client’s invoices', async () => {
      const link = await as(acmeUser.token, 'post', `/portal/invoices/${ids.invIssued}/pay-link`).expect(200);
      expect(link.body.url).toMatch(/\/pay\/[A-Za-z0-9_-]{20,}$/);
      expect(link.body).not.toHaveProperty('token');
      await as(globexUser.token, 'post', `/portal/invoices/${ids.invIssued}/pay-link`).expect(404);
      const pdf = await as(acmeUser.token, 'get', `/portal/invoices/${ids.invIssued}/pdf`).expect(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      await as(globexUser.token, 'get', `/portal/invoices/${ids.invIssued}/pdf`).expect(404);
      await as(acmeUser.token, 'get', `/portal/invoices/${ids.invDraft}/pdf`).expect(404);

      const paid = await invoice(ids.acme, { issue: true });
      await staff('post', '/payments').send({ invoiceId: paid, amount: 11800, method: 'BANK_TRANSFER' }).expect(201);
      expect((await as(acmeUser.token, 'post', `/portal/invoices/${paid}/pay-link`).expect(409)).body.code).toBe('NOTHING_TO_PAY');
    });
  });

  describe('revocation', () => {
    it('revoking access takes effect immediately and can be re-granted', async () => {
      await as(acmeUser.token, 'get', '/portal/me').expect(200);
      await staff('delete', `/clients/${ids.acme}/portal-users/${acmeUser.membershipId}`).expect(204);
      const denied = await as(acmeUser.token, 'get', '/portal/me');
      expect([401, 403]).toContain(denied.status);
      const state = await db.tenant(
        async (tx) => ({
          access: await tx.clientPortalAccess.findUnique({ where: { membershipId: acmeUser.membershipId } }),
          membership: await tx.membership.findUniqueOrThrow({ where: { id: acmeUser.membershipId } }),
        }),
        { tenantId: a.tenantId },
      );
      expect(state.access).toBeNull();
      expect(state.membership.status).toBe('SUSPENDED');
      expect((await staff('get', `/clients/${ids.acme}/portal-users`).expect(200)).body.users).toEqual([]);
      await staff('delete', `/clients/${ids.acme}/portal-users/${acmeUser.membershipId}`).expect(404);

      const again = await staff('post', `/clients/${ids.acme}/portal-users`).send({ email: acmeUser.email }).expect(201);
      const accepted = await request(server()).post(`/api/v1/invitations/token/${tokenOf(again.body.inviteUrl)}/accept`).send({ password: CLIENT_PASSWORD }).expect(200);
      const me = await as(accepted.body.accessToken, 'get', '/portal/me').expect(200);
      expect(me.body.client.id).toBe(ids.acme);
    });
  });
});
