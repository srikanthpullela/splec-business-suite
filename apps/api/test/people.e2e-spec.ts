import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/core/db/db.service';
import { createTestApp, registerCompany, PASSWORD, type TestCompany } from './helpers';

const NEW_PASSWORD = 'An0therStrongPass!';

describe('People & company administration (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany;
  let b: TestCompany;
  let roles: Record<string, string>;
  const server = () => app.getHttpServer();
  const bearer = (token: string, method: 'get' | 'post' | 'patch' | 'delete', url: string) =>
    request(server())[method](url).set('Authorization', `Bearer ${token}`);
  const tokenOf = (inviteUrl: string) => inviteUrl.split('/invite/')[1]!;

  function invite(co: TestCompany, email: string, roleId: string, extra: Record<string, unknown> = {}) {
    return co.as('post', '/api/v1/invitations').send({ email, roleId, ...extra });
  }

  /** Invites a brand-new user into `co` and accepts; returns their access token + membership id. */
  async function addMember(co: TestCompany, roleKey: string, roleMap = roles) {
    const email = `member+${randomUUID().slice(0, 10)}@example.com`;
    const res = await invite(co, email, roleMap[roleKey]!).expect(201);
    const accepted = await request(server())
      .post(`/api/v1/invitations/token/${tokenOf(res.body.inviteUrl)}/accept`)
      .send({ firstName: 'New', lastName: 'Member', password: NEW_PASSWORD })
      .expect(200);
    const me = await bearer(accepted.body.accessToken, 'get', '/api/v1/auth/me').expect(200);
    return { email, token: accepted.body.accessToken as string, membershipId: me.body.membership.id as string };
  }

  beforeAll(async () => {
    app = await createTestApp();
    a = await registerCompany(app);
    b = await registerCompany(app);
    const res = await a.as('get', '/api/v1/roles').expect(200);
    roles = Object.fromEntries(res.body.map((r: { key: string; id: string }) => [r.key, r.id]));
  });

  afterAll(async () => app.close());

  describe('company profile', () => {
    it('updates the profile and derives the GST state from the GSTIN', async () => {
      const res = await a
        .as('patch', '/api/v1/company/profile')
        .send({ displayName: 'Splec Developers', legalName: 'Splec Developers Pvt Ltd', gstin: '29abcde1234f1z5', pan: 'ABCDE1234F', invoicePrefix: 'SPL', brandColor: '#112233' })
        .expect(200);
      expect(res.body).toMatchObject({ displayName: 'Splec Developers', gstin: '29ABCDE1234F1Z5', stateCode: '29', state: 'Karnataka', invoicePrefix: 'SPL' });
      const me = await a.as('get', '/api/v1/auth/me').expect(200);
      expect(me.body.tenant.name).toBe('Splec Developers');
      const got = await a.as('get', '/api/v1/company/profile').expect(200);
      expect(got.body.brandColor).toBe('#112233');
    });

    it('rejects an invalid GSTIN, a mismatched state and a PAN that does not match the GSTIN', async () => {
      const bad = await a.as('patch', '/api/v1/company/profile').send({ gstin: '29ABCDE1234' }).expect(400);
      expect(bad.body.code).toBe('VALIDATION_ERROR');
      await a.as('patch', '/api/v1/company/profile').send({ gstin: '29ABCDE1234F1Z5', stateCode: '27' }).expect(400);
      await a.as('patch', '/api/v1/company/profile').send({ pan: 'ZZZZZ9999Z' }).expect(400);
    });

    it('records an audit entry with the diff', async () => {
      const rows = await app.get(Db).tenant((tx) => tx.auditLog.findMany({ where: { tenantId: a.tenantId, action: 'company.updated' } }), { tenantId: a.tenantId });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0]!.changes).toHaveProperty('gstin');
    });
  });

  describe('departments & branches', () => {
    it('supports CRUD with unique names and member counts', async () => {
      const created = await a.as('post', '/api/v1/departments').send({ name: 'Engineering', code: 'eng', headId: a.membershipId }).expect(201);
      expect(created.body).toMatchObject({ name: 'Engineering', code: 'ENG', memberCount: 0, head: { membershipId: a.membershipId } });
      await a.as('post', '/api/v1/departments').send({ name: 'engineering' }).expect(409);
      const updated = await a.as('patch', `/api/v1/departments/${created.body.id}`).send({ description: 'Builds things' }).expect(200);
      expect(updated.body.description).toBe('Builds things');
      await a.as('patch', `/api/v1/employees/${a.membershipId}`).send({ departmentId: created.body.id }).expect(200);
      const list = await a.as('get', '/api/v1/departments').expect(200);
      expect(list.body.find((d: { id: string }) => d.id === created.body.id).memberCount).toBe(1);
      await a.as('delete', `/api/v1/departments/${created.body.id}`).expect(204);
      const after = await a.as('get', `/api/v1/employees/${a.membershipId}`).expect(200);
      expect(after.body.department).toBeNull();
    });

    it('manages branches with a single head office', async () => {
      const hq = await a.as('post', '/api/v1/branches').send({ name: 'Bengaluru HQ', isHeadOffice: true, gstin: '29ABCDE1234F1Z5' }).expect(201);
      expect(hq.body).toMatchObject({ isHeadOffice: true, stateCode: '29', state: 'Karnataka' });
      const pune = await a.as('post', '/api/v1/branches').send({ name: 'Pune', isHeadOffice: true, stateCode: '27' }).expect(201);
      const list = await a.as('get', '/api/v1/branches').expect(200);
      expect(list.body.filter((x: { isHeadOffice: boolean }) => x.isHeadOffice).map((x: { id: string }) => x.id)).toEqual([pune.body.id]);
      await a.as('post', '/api/v1/branches').send({ name: 'Bad', gstin: 'NOTAGSTIN' }).expect(400);
      await a.as('delete', `/api/v1/branches/${hq.body.id}`).expect(204);
    });
  });

  describe('invitations', () => {
    it('invites a new user who accepts, signs in and gets the invited role', async () => {
      const dept = await a.as('post', '/api/v1/departments').send({ name: `Delivery ${randomUUID().slice(0, 4)}` }).expect(201);
      const email = `pm+${randomUUID().slice(0, 10)}@example.com`;
      const res = await invite(a, email, roles.project_manager!, { departmentId: dept.body.id, designation: 'Delivery Lead' }).expect(201);
      expect(res.body.inviteUrl).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
      expect(res.body.emailSent).toBe(false);
      expect(res.body.invitation).toMatchObject({ email, status: 'PENDING', role: { key: 'project_manager' } });
      expect(JSON.stringify(res.body)).not.toContain('tokenHash');
      await invite(a, email, roles.employee!).expect(409);

      const token = tokenOf(res.body.inviteUrl);
      const lookup = await request(server()).get(`/api/v1/invitations/token/${token}`).expect(200);
      expect(lookup.body).toMatchObject({ email, tenantName: 'Splec Developers', roleName: 'Project Manager', userExists: false });
      await request(server()).get(`/api/v1/invitations/token/${'x'.repeat(43)}`).expect(404);

      await request(server()).post(`/api/v1/invitations/token/${token}/accept`).send({ password: NEW_PASSWORD }).expect(400);
      const accepted = await request(server())
        .post(`/api/v1/invitations/token/${token}/accept`)
        .send({ firstName: 'Priya', lastName: 'Menon', password: NEW_PASSWORD })
        .expect(200);
      expect(accepted.headers['set-cookie']?.toString()).toContain('splec');
      await request(server()).post(`/api/v1/invitations/token/${token}/accept`).send({ firstName: 'X', lastName: 'Y', password: NEW_PASSWORD }).expect(410);

      const login = await request(server()).post('/api/v1/auth/login').send({ email, password: NEW_PASSWORD }).expect(200);
      const me = await bearer(login.body.accessToken, 'get', '/api/v1/auth/me').expect(200);
      expect(me.body.tenant.id).toBe(a.tenantId);
      expect(me.body.membership.roleKey).toBe('project_manager');
      expect(me.body.user.emailVerified).toBe(true);
      expect(me.body.permissions).toContain('projects.create');
      expect(me.body.permissions).not.toContain('roles.manage');

      const detail = await a.as('get', `/api/v1/employees/${me.body.membership.id}`).expect(200);
      expect(detail.body).toMatchObject({ designation: 'Delivery Lead', department: { id: dept.body.id }, status: 'ACTIVE' });
      expect(detail.body.employeeCode).toMatch(/^EMP-\d{3}$/);
      const list = await a.as('get', '/api/v1/invitations?status=ACCEPTED').expect(200);
      expect(list.body.map((i: { email: string }) => i.email)).toContain(email);
    });

    it('lets a user from another company join with their existing password', async () => {
      const res = await invite(a, b.email, roles.employee!).expect(201);
      const token = tokenOf(res.body.inviteUrl);
      const lookup = await request(server()).get(`/api/v1/invitations/token/${token}`).expect(200);
      expect(lookup.body.userExists).toBe(true);
      await request(server()).post(`/api/v1/invitations/token/${token}/accept`).send({ password: 'Wr0ngPassword!!' }).expect(400);
      const accepted = await request(server()).post(`/api/v1/invitations/token/${token}/accept`).send({ password: PASSWORD }).expect(200);
      const me = await bearer(accepted.body.accessToken, 'get', '/api/v1/auth/me').expect(200);
      expect(me.body.tenant.id).toBe(a.tenantId);
      expect(me.body.memberships.map((m: { tenantId: string }) => m.tenantId).sort()).toEqual([a.tenantId, b.tenantId].sort());
      await invite(a, b.email, roles.employee!).expect(409);
    });

    it('revoked invitations cannot be accepted; resend issues a new link', async () => {
      const email = `rv+${randomUUID().slice(0, 10)}@example.com`;
      const res = await invite(a, email, roles.employee!).expect(201);
      await a.as('post', `/api/v1/invitations/${res.body.invitation.id}/revoke`).expect(200);
      await request(server())
        .post(`/api/v1/invitations/token/${tokenOf(res.body.inviteUrl)}/accept`)
        .send({ firstName: 'R', lastName: 'V', password: NEW_PASSWORD })
        .expect(410);
      await a.as('post', `/api/v1/invitations/${res.body.invitation.id}/resend`).expect(409);

      const second = await invite(a, `rs+${randomUUID().slice(0, 10)}@example.com`, roles.employee!).expect(201);
      const resent = await a.as('post', `/api/v1/invitations/${second.body.invitation.id}/resend`).expect(200);
      expect(resent.body.inviteUrl).not.toBe(second.body.inviteUrl);
      await request(server()).get(`/api/v1/invitations/token/${tokenOf(second.body.inviteUrl)}`).expect(404);
      await request(server()).get(`/api/v1/invitations/token/${tokenOf(resent.body.inviteUrl)}`).expect(200);
    });

    it('cannot invite as owner', async () => {
      const res = await invite(a, `own+${randomUUID().slice(0, 8)}@example.com`, roles.owner!).expect(403);
      expect(res.body.code).toBe('OWNER_ROLE_RESERVED');
    });

    it('enforces the plan employee limit (active members + pending invitations)', async () => {
      const c = await registerCompany(app);
      const db = app.get(Db);
      await db.tenant(
        async (tx) => {
          const plan = await tx.plan.findUniqueOrThrow({ where: { key: 'free' } });
          await tx.subscription.update({ where: { tenantId: c.tenantId }, data: { planId: plan.id } });
        },
        { tenantId: c.tenantId },
      );
      const cRoles = await c.as('get', '/api/v1/roles').expect(200);
      const employeeRole = cRoles.body.find((r: { key: string }) => r.key === 'employee').id;
      await invite(c, `l1+${randomUUID().slice(0, 8)}@example.com`, employeeRole).expect(201);
      const second = await invite(c, `l2+${randomUUID().slice(0, 8)}@example.com`, employeeRole).expect(201);
      const third = await invite(c, `l3+${randomUUID().slice(0, 8)}@example.com`, employeeRole).expect(403);
      expect(third.body.code).toBe('PLAN_LIMIT');
      expect(third.body.message).toMatch(/Free plan allows 3/);
      await invite(c, `l4+${randomUUID().slice(0, 8)}@example.com`, employeeRole).expect(403);
      await c.as('post', `/api/v1/invitations/${second.body.invitation.id}/revoke`).expect(200);
      await invite(c, `l5+${randomUUID().slice(0, 8)}@example.com`, employeeRole).expect(201);
    });
  });

  describe('employees', () => {
    it('lists, filters and searches members', async () => {
      const res = await a.as('get', '/api/v1/employees?pageSize=100').expect(200);
      expect(res.body.total).toBeGreaterThanOrEqual(3);
      expect(res.body.items[0]).toMatchObject({ isOwner: true, role: { key: 'owner' } });
      const pms = await a.as('get', `/api/v1/employees?roleId=${roles.project_manager}`).expect(200);
      expect(pms.body.items.every((e: { role: { key: string } }) => e.role.key === 'project_manager')).toBe(true);
      const search = await a.as('get', '/api/v1/employees?q=priya').expect(200);
      expect(search.body.items.map((e: { name: string }) => e.name)).toContain('Priya Menon');
      const options = await a.as('get', '/api/v1/employees/options').expect(200);
      expect(options.body[0]).toEqual(expect.objectContaining({ membershipId: expect.any(String), name: expect.any(String) }));
    });

    it('updates profiles and enforces role-change rules', async () => {
      const m = await addMember(a, 'employee');
      const res = await a
        .as('patch', `/api/v1/employees/${m.membershipId}`)
        .send({ designation: 'Senior Engineer', skills: ['React', 'NestJS'], weeklyCapacityHours: 30, billableRatePerHour: 2500, reportingManagerId: a.membershipId, roleId: roles.team_lead })
        .expect(200);
      expect(res.body).toMatchObject({ designation: 'Senior Engineer', skills: ['React', 'NestJS'], weeklyCapacityHours: 30, billableRatePerHour: '2500.00', role: { key: 'team_lead' } });
      expect(res.body.reportingManager.membershipId).toBe(a.membershipId);
      expect(res.body.workload).toMatchObject({ openTasks: 0, overdueTasks: 0, completedLast30Days: 0, weeklyCapacityHours: 30, utilizationPercent: 0 });
      expect(res.body.workload.note).toMatch(/not a performance score/);

      await a.as('patch', `/api/v1/employees/${m.membershipId}`).send({ roleId: roles.owner }).expect(403);
      const ownerChange = await a.as('patch', `/api/v1/employees/${a.membershipId}`).send({ roleId: roles.admin }).expect(403);
      expect(ownerChange.body.code).toBe('OWNER_ROLE_LOCKED');
      await a.as('patch', `/api/v1/employees/${m.membershipId}`).send({ reportingManagerId: m.membershipId }).expect(400);
      await a.as('patch', `/api/v1/employees/${a.membershipId}`).send({ reportingManagerId: m.membershipId }).expect(400); // loop
      const workload = await a.as('get', `/api/v1/employees/${m.membershipId}/workload`).expect(200);
      expect(workload.body.activeProjects).toEqual([]);
    });

    it('deactivation revokes access immediately; reactivation restores it', async () => {
      const m = await addMember(a, 'employee');
      await bearer(m.token, 'get', '/api/v1/auth/me').expect(200);
      await a.as('post', `/api/v1/employees/${a.membershipId}/deactivate`).send({}).expect(403);
      const res = await a.as('post', `/api/v1/employees/${m.membershipId}/deactivate`).send({}).expect(200);
      expect(res.body.status).toBe('SUSPENDED');
      expect(res.body.employmentStatus).toBe('ACTIVE');
      const denied = await bearer(m.token, 'get', '/api/v1/auth/me').expect(401);
      expect(denied.body.code).toBe('MEMBERSHIP_INACTIVE');
      const suspended = await a.as('get', '/api/v1/employees?status=SUSPENDED').expect(200);
      expect(suspended.body.items.map((e: { membershipId: string }) => e.membershipId)).toContain(m.membershipId);
      await a.as('post', `/api/v1/employees/${m.membershipId}/reactivate`).expect(200);
      await bearer(m.token, 'get', '/api/v1/auth/me').expect(200);
    });

    it('an admin cannot deactivate the owner', async () => {
      const admin = await addMember(a, 'admin');
      const res = await bearer(admin.token, 'post', `/api/v1/employees/${a.membershipId}/deactivate`).send({}).expect(403);
      expect(res.body.code).toBe('OWNER_PROTECTED');
    });
  });

  describe('roles', () => {
    it('lists roles with member counts and the permission catalog', async () => {
      const res = await a.as('get', '/api/v1/roles').expect(200);
      const owner = res.body.find((r: { key: string }) => r.key === 'owner');
      expect(owner).toMatchObject({ isSystem: true, isLocked: true, memberCount: 1 });
      const catalog = await a.as('get', '/api/v1/roles/permissions').expect(200);
      expect(catalog.body.map((g: { module: string }) => g.module)).toContain('employees');
    });

    it('creates, updates and deletes custom roles with rules', async () => {
      const created = await a.as('post', '/api/v1/roles').send({ name: 'QA Engineer', permissions: ['dashboard.view', 'tasks.view_assigned'] }).expect(201);
      expect(created.body).toMatchObject({ key: 'qa_engineer', isSystem: false, memberCount: 0 });
      await a.as('post', '/api/v1/roles').send({ name: 'qa engineer' }).expect(409);
      await a.as('post', '/api/v1/roles').send({ name: 'Bad', permissions: ['root.everything'] }).expect(400);
      const updated = await a.as('patch', `/api/v1/roles/${created.body.id}`).send({ permissions: ['dashboard.view', 'tasks.view_all', 'tasks.comment'] }).expect(200);
      expect(updated.body.permissions).toEqual(['dashboard.view', 'tasks.view_all', 'tasks.comment']);

      const locked = await a.as('patch', `/api/v1/roles/${roles.owner}`).send({ permissions: ['dashboard.view'] }).expect(403);
      expect(locked.body.code).toBe('ROLE_LOCKED');
      await a.as('patch', `/api/v1/roles/${roles.team_lead}`).send({ description: 'Leads a squad' }).expect(200);
      await a.as('delete', `/api/v1/roles/${roles.employee}`).expect(403);

      const inv = await invite(a, `qa+${randomUUID().slice(0, 8)}@example.com`, created.body.id).expect(201);
      await a.as('delete', `/api/v1/roles/${created.body.id}`).expect(409);
      await a.as('post', `/api/v1/invitations/${inv.body.invitation.id}/revoke`).expect(200);
      await a.as('delete', `/api/v1/roles/${created.body.id}`).expect(204);
    });

    it('employee-role users cannot view or manage roles', async () => {
      const emp = await addMember(a, 'employee');
      await bearer(emp.token, 'get', '/api/v1/roles').expect(403);
      await bearer(emp.token, 'post', '/api/v1/roles').send({ name: 'Sneaky', permissions: ['roles.manage'] }).expect(403);
      await bearer(emp.token, 'post', '/api/v1/invitations').send({ email: 'x@example.com', roleId: roles.admin }).expect(403);
      await bearer(emp.token, 'patch', '/api/v1/company/profile').send({ displayName: 'Hacked' }).expect(403);
      await bearer(emp.token, 'get', '/api/v1/employees/options').expect(200);
      await a.as('patch', `/api/v1/employees/${a.membershipId}`).send({ costRatePerHour: 1200 }).expect(200);
      const peer = await bearer(emp.token, 'get', `/api/v1/employees/${a.membershipId}`).expect(200);
      expect(peer.body).toMatchObject({ costRatePerHour: null, billableRatePerHour: null, ratesVisible: false });
      const self = await bearer(emp.token, 'get', `/api/v1/employees/${emp.membershipId}`).expect(200);
      expect(self.body.ratesVisible).toBe(true);
    });
  });

  describe('cross-tenant isolation', () => {
    it("company B cannot read or reference company A's people data", async () => {
      const dept = await a.as('post', '/api/v1/departments').send({ name: `Secret ${randomUUID().slice(0, 4)}` }).expect(201);
      const inv = await invite(a, `iso+${randomUUID().slice(0, 8)}@example.com`, roles.employee!).expect(201);

      await b.as('get', `/api/v1/employees/${a.membershipId}`).expect(404);
      await b.as('patch', `/api/v1/employees/${a.membershipId}`).send({ designation: 'x' }).expect(404);
      await b.as('post', `/api/v1/employees/${a.membershipId}/deactivate`).send({}).expect(404);
      await b.as('patch', `/api/v1/departments/${dept.body.id}`).send({ name: 'Pwned' }).expect(404);
      await b.as('delete', `/api/v1/departments/${dept.body.id}`).expect(404);
      await b.as('patch', `/api/v1/roles/${roles.team_lead}`).send({ name: 'Pwned' }).expect(404);
      await b.as('delete', `/api/v1/roles/${roles.team_lead}`).expect(404);
      await b.as('post', `/api/v1/invitations/${inv.body.invitation.id}/revoke`).expect(404);

      await b.as('post', '/api/v1/invitations').send({ email: `x+${randomUUID().slice(0, 6)}@example.com`, roleId: roles.employee }).expect(400);
      await b.as('patch', `/api/v1/employees/${b.membershipId}`).send({ departmentId: dept.body.id }).expect(400);
      await b.as('patch', `/api/v1/employees/${b.membershipId}`).send({ reportingManagerId: a.membershipId }).expect(400);
      await b.as('post', '/api/v1/departments').send({ name: 'Ops', headId: a.membershipId }).expect(400);

      const list = await b.as('get', '/api/v1/employees?pageSize=100').expect(200);
      expect(list.body.items.map((e: { membershipId: string }) => e.membershipId)).not.toContain(a.membershipId);
      const depts = await b.as('get', '/api/v1/departments').expect(200);
      expect(depts.body.map((d: { id: string }) => d.id)).not.toContain(dept.body.id);
      const invites = await b.as('get', '/api/v1/invitations').expect(200);
      expect(invites.body.map((i: { id: string }) => i.id)).not.toContain(inv.body.invitation.id);
      const bRoles = await b.as('get', '/api/v1/roles').expect(200);
      expect(bRoles.body.map((r: { id: string }) => r.id)).not.toContain(roles.team_lead);
    });
  });
});
