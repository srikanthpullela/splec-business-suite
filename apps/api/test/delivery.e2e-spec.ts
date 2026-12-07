import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

const P = '/api/v1/projects';
const T = '/api/v1/tasks';

describe('Project delivery (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany;
  let b: TestCompany;
  let employee: TestCompany;

  /** Creates an ACTIVE `employee`-role user in company `co` and logs them in. */
  async function addEmployee(co: TestCompany, firstName = 'Emma'): Promise<TestCompany> {
    const email = `emp+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    await app.get(Db).tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: co.tenantId, key: 'employee' } });
        const user = await tx.user.create({ data: { email, firstName, lastName: 'Employee', passwordHash, emailVerifiedAt: new Date() } });
        await tx.membership.create({ data: { tenantId: co.tenantId, userId: user.id, roleId: role.id } });
      },
      { tenantId: co.tenantId },
    );
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  const outbox = (co: TestCompany, type: string) =>
    app.get(Db).tenant((tx) => tx.outboxEvent.findMany({ where: { tenantId: co.tenantId, type }, orderBy: { createdAt: 'asc' } }), { tenantId: co.tenantId });

  beforeAll(async () => {
    app = await createTestApp();
    a = await registerCompany(app);
    b = await registerCompany(app);
    employee = await addEmployee(a);
  });

  afterAll(async () => app.close());

  describe('projects', () => {
    it('creates projects with generated, de-duplicated codes and the creator as manager', async () => {
      const p1 = await a.as('post', P).send({ name: 'Website Revamp', budget: 100000, dueDate: '2030-12-31' }).expect(201);
      expect(p1.body).toMatchObject({ code: 'WR', status: 'PLANNING', budget: '100000.00', currency: 'INR', canManage: true, myRole: 'MANAGER' });
      expect(p1.body.manager.membershipId).toBe(a.membershipId);
      expect(p1.body.members).toEqual([expect.objectContaining({ membershipId: a.membershipId, role: 'MANAGER' })]);
      expect(p1.body.health.indicators).toHaveLength(6);

      const p2 = await a.as('post', P).send({ name: 'Web Redesign' }).expect(201);
      expect(p2.body.code).toBe('WR2');
      const p3 = await a.as('post', P).send({ name: 'Mobile App', code: 'mob' }).expect(201);
      expect(p3.body.code).toBe('MOB');
      await a.as('post', P).send({ name: 'Dup', code: 'MOB' }).expect(409);
      await a.as('post', P).send({ name: 'Bad code', code: '1X' }).expect(400);
      await a.as('post', P).send({ name: 'Bad dates', startDate: '2030-02-01', dueDate: '2030-01-01' }).expect(400);
      expect((await outbox(a, 'project.created')).length).toBeGreaterThanOrEqual(3);
    });

    it('lists, filters, summarises, updates and soft-deletes projects', async () => {
      const p = await a.as('post', P).send({ name: 'Lifecycle Project' }).expect(201);
      const list = await a.as('get', `${P}?q=lifecycle`).expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0]).toMatchObject({ code: p.body.code, memberCount: 1, progress: 0, taskCounts: { total: 0, done: 0, open: 0, overdue: 0 } });
      expect(list.body.items[0].health).toEqual({ score: expect.any(Number), status: expect.any(String) });
      expect((await a.as('get', `${P}?managerId=me&status=PLANNING`).expect(200)).body.total).toBeGreaterThanOrEqual(1);

      const done = await a.as('patch', `${P}/${p.body.id}`).send({ status: 'COMPLETED', priority: 'HIGH' }).expect(200);
      expect(done.body.completedAt).toBeTruthy();
      expect(done.body.progress).toBe(100);
      const completed = await outbox(a, 'project.completed');
      expect(completed.some((e) => (e.payload as { projectId: string }).projectId === p.body.id)).toBe(true);
      expect((await outbox(a, 'project.status_changed')).length).toBeGreaterThanOrEqual(1);

      const summary = await a.as('get', `${P}/summary`).expect(200);
      expect(summary.body.byStatus.COMPLETED).toBeGreaterThanOrEqual(1);
      expect(summary.body.total).toBeGreaterThanOrEqual(1);

      const reopened = await a.as('patch', `${P}/${p.body.id}`).send({ status: 'IN_PROGRESS' }).expect(200);
      expect(reopened.body.completedAt).toBeNull();

      await a.as('delete', `${P}/${p.body.id}`).expect(204);
      await a.as('get', `${P}/${p.body.id}`).expect(404);
    });

    it('manages members and milestones', async () => {
      const p = await a.as('post', P).send({ name: 'Team Project' }).expect(201);
      const members = await a.as('post', `${P}/${p.body.id}/members`).send({ membershipId: employee.membershipId, role: 'LEAD' }).expect(201);
      expect(members.body).toHaveLength(2);
      await a.as('post', `${P}/${p.body.id}/members`).send({ membershipId: employee.membershipId }).expect(409);
      await a.as('patch', `${P}/${p.body.id}/members/${employee.membershipId}`).send({ role: 'MEMBER' }).expect(200);
      await a.as('delete', `${P}/${p.body.id}/members/${a.membershipId}`).expect(400); // manager cannot be removed
      await a.as('delete', `${P}/${p.body.id}/members/${employee.membershipId}`).expect(204);

      const ms = await a.as('post', `${P}/${p.body.id}/milestones`).send({ name: 'Design sign-off', dueDate: '2020-01-01', amount: 25000 }).expect(201);
      expect(ms.body).toMatchObject({ status: 'PENDING', overdue: true, amount: '25000.00', position: 0 });
      const health = await a.as('get', `${P}/${p.body.id}/health`).expect(200);
      expect(health.body.indicators.find((i: { key: string }) => i.key === 'milestones')).toMatchObject({ value: 0, status: 'critical' });
      expect(health.body.warnings).toContain('1 milestone missed or overdue');

      const completed = await a.as('patch', `/api/v1/milestones/${ms.body.id}`).send({ status: 'COMPLETED' }).expect(200);
      expect(completed.body.completedAt).toBeTruthy();
      expect(completed.body.overdue).toBe(false);
      expect((await outbox(a, 'milestone.completed')).some((e) => (e.payload as { milestoneId: string }).milestoneId === ms.body.id)).toBe(true);
      const all = await a.as('get', `/api/v1/milestones?projectId=${p.body.id}`).expect(200);
      expect(all.body.items).toHaveLength(1);
      await a.as('delete', `/api/v1/milestones/${ms.body.id}`).expect(204);
    });
  });

  describe('tasks', () => {
    let project: { id: string; code: string };
    let other: { id: string };

    beforeAll(async () => {
      project = (await a.as('post', P).send({ name: 'Kanban Board', code: 'KB' }).expect(201)).body;
      other = (await a.as('post', P).send({ name: 'Other Work', code: 'OW' }).expect(201)).body;
    });

    it('assigns sequential keys per project and searches by key', async () => {
      const t1 = await a.as('post', T).send({ projectId: project.id, title: 'First' }).expect(201);
      const t2 = await a.as('post', T).send({ projectId: project.id, title: 'Second', type: 'STORY', storyPoints: 5 }).expect(201);
      const o1 = await a.as('post', T).send({ projectId: other.id, title: 'Elsewhere' }).expect(201);
      expect([t1.body.key, t2.body.key, o1.body.key]).toEqual(['KB-1', 'KB-2', 'OW-1']);
      expect(t1.body.reporter.membershipId).toBe(a.membershipId);
      expect(t1.body.status).toBe('TODO');

      const found = await a.as('get', `${T}?q=kb-2`).expect(200);
      expect(found.body.items.map((t: { key: string }) => t.key)).toEqual(['KB-2']);
      const activity = await a.as('get', `${T}/${t1.body.id}/activity`).expect(200);
      expect(activity.body[0]).toMatchObject({ type: 'CREATED' });
      expect((await outbox(a, 'task.created')).length).toBeGreaterThanOrEqual(3);
    });

    it('moves tasks between columns and positions between neighbours', async () => {
      const mk = async (title: string) => (await a.as('post', T).send({ projectId: project.id, title, status: 'TESTING' }).expect(201)).body;
      const x = await mk('X');
      const y = await mk('Y');
      const z = await mk('Z');
      expect(x.position).toBeLessThan(y.position);

      // Reorder within the column: Z between X and Y.
      const moved = await a.as('post', `${T}/${z.id}/move`).send({ status: 'TESTING', afterId: x.id, beforeId: y.id }).expect(200);
      expect(moved.body.position).toBeGreaterThan(x.position);
      expect(moved.body.position).toBeLessThan(y.position);
      // Only `afterId` given → placed directly after X (still before Y).
      const again = await a.as('post', `${T}/${y.id}/move`).send({ status: 'TESTING', afterId: x.id }).expect(200);
      expect(again.body.position).toBeGreaterThan(x.position);
      expect(again.body.position).toBeLessThan(moved.body.position);

      const board = await a.as('get', `${T}/board?projectId=${project.id}`).expect(200);
      const testing = board.body.columns.find((c: { status: string }) => c.status === 'TESTING');
      expect(testing.tasks.map((t: { title: string }) => t.title)).toEqual(['X', 'Y', 'Z']);
      expect(board.body.columns.map((c: { status: string }) => c.status)).toEqual(['BACKLOG', 'TODO', 'IN_PROGRESS', 'CODE_REVIEW', 'TESTING', 'BLOCKED', 'DONE']);

      // Change column → status changes and activity is logged.
      const toDone = await a.as('post', `${T}/${x.id}/move`).send({ status: 'DONE' }).expect(200);
      expect(toDone.body.status).toBe('DONE');
      expect(toDone.body.completedAt).toBeTruthy();
      const activity = await a.as('get', `${T}/${x.id}/activity`).expect(200);
      expect(activity.body.find((e: { type: string }) => e.type === 'STATUS_CHANGED').data).toEqual({ from: 'TESTING', to: 'DONE' });
      expect((await outbox(a, 'task.completed')).some((e) => (e.payload as { taskId: string }).taskId === x.id)).toBe(true);

      await a.as('post', `${T}/${y.id}/move`).send({ status: 'TESTING', afterId: y.id }).expect(400);
    });

    it('sets completedAt on DONE, logs field diffs and assignment, auto-adds assignee to the team', async () => {
      const t = (await a.as('post', T).send({ projectId: project.id, title: 'Ship it', dueDate: '2020-01-01' }).expect(201)).body;
      expect(t.overdue).toBe(true);
      const updated = await a.as('patch', `${T}/${t.id}`).send({ status: 'DONE', priority: 'HIGHEST', assigneeId: employee.membershipId, labels: ['release'] }).expect(200);
      expect(updated.body).toMatchObject({ status: 'DONE', priority: 'HIGHEST', overdue: false, labels: ['release'] });
      expect(updated.body.completedAt).toBeTruthy();
      expect(updated.body.assignee.membershipId).toBe(employee.membershipId);

      const types = (await a.as('get', `${T}/${t.id}/activity`).expect(200)).body.map((e: { type: string }) => e.type);
      expect(types).toEqual(expect.arrayContaining(['CREATED', 'STATUS_CHANGED', 'ASSIGNED', 'UPDATED']));
      const assigned = await outbox(a, 'task.assigned');
      expect(assigned.some((e) => (e.payload as { assigneeMembershipId: string }).assigneeMembershipId === employee.membershipId)).toBe(true);

      const team = await a.as('get', `${P}/${project.id}/members`).expect(200);
      expect(team.body.map((m: { membershipId: string }) => m.membershipId)).toContain(employee.membershipId);

      const reopened = await a.as('patch', `${T}/${t.id}`).send({ status: 'TODO' }).expect(200);
      expect(reopened.body.completedAt).toBeNull();
    });

    it('supports subtasks, epics, milestones and dependencies with validation', async () => {
      const epic = (await a.as('post', T).send({ projectId: project.id, title: 'Epic', type: 'EPIC' }).expect(201)).body;
      const story = (await a.as('post', T).send({ projectId: project.id, title: 'Story', type: 'STORY', epicId: epic.id }).expect(201)).body;
      const sub = (await a.as('post', T).send({ projectId: project.id, title: 'Sub', parentId: story.id }).expect(201)).body;
      const foreign = (await a.as('post', T).send({ projectId: other.id, title: 'Foreign' }).expect(201)).body;

      await a.as('post', T).send({ projectId: project.id, title: 'x', parentId: foreign.id }).expect(400);
      await a.as('post', T).send({ projectId: project.id, title: 'x', epicId: story.id }).expect(400);
      await a.as('patch', `${T}/${story.id}`).send({ parentId: sub.id }).expect(400); // cycle

      const detail = await a.as('get', `${T}/${story.id}`).expect(200);
      expect(detail.body.epic.key).toBe(epic.key);
      expect(detail.body.subtasks.map((s: { key: string }) => s.key)).toEqual([sub.key]);
      expect(detail.body.subtaskCount).toBe(1);

      await a.as('post', `${T}/${story.id}/dependencies`).send({ dependsOnTaskId: story.id }).expect(400);
      const dep = await a.as('post', `${T}/${story.id}/dependencies`).send({ dependsOnTaskId: foreign.id }).expect(201);
      expect(dep.body.dependsOn.map((d: { key: string }) => d.key)).toEqual([foreign.key]);
      await a.as('post', `${T}/${foreign.id}/dependencies`).send({ dependsOnTaskId: story.id }).expect(400);
      expect((await a.as('get', `${T}/${foreign.id}`).expect(200)).body.blocks.map((d: { key: string }) => d.key)).toEqual([story.key]);
      await a.as('delete', `${T}/${story.id}/dependencies/${foreign.id}`).expect(204);
      await a.as('delete', `${T}/${story.id}/dependencies/${foreign.id}`).expect(404);

      await a.as('delete', `${T}/${story.id}`).expect(204);
      await a.as('get', `${T}/${story.id}`).expect(404);
      await a.as('get', `${T}/${sub.id}`).expect(404);
    });

    it('handles comments (author-only edits) and reports health indicators for open bugs', async () => {
      const bug = (await a.as('post', T).send({ projectId: project.id, title: 'Crash on login', type: 'BUG', severity: 'BLOCKER', assigneeId: employee.membershipId }).expect(201)).body;
      const c = await employee.as('post', `${T}/${bug.id}/comments`).send({ body: 'Looking into it' }).expect(201);
      expect(c.body).toMatchObject({ body: 'Looking into it', isMine: true });
      await a.as('patch', `/api/v1/comments/${c.body.id}`).send({ body: 'hijack' }).expect(403);
      const edited = await employee.as('patch', `/api/v1/comments/${c.body.id}`).send({ body: 'Fixed in next build' }).expect(200);
      expect(edited.body.editedAt).toBeTruthy();
      const list = await a.as('get', `${T}/${bug.id}/comments`).expect(200);
      expect(list.body).toEqual([expect.objectContaining({ body: 'Fixed in next build', isMine: false })]);
      expect((await a.as('get', `${T}/${bug.id}`).expect(200)).body.commentCount).toBe(1);
      expect((await outbox(a, 'task.commented')).length).toBeGreaterThanOrEqual(1);
      await employee.as('delete', `/api/v1/comments/${c.body.id}`).expect(204);

      const health = await a.as('get', `${P}/${project.id}/health`).expect(200);
      expect(health.body.score).toEqual(expect.any(Number));
      expect(['healthy', 'at_risk', 'critical']).toContain(health.body.status);
      expect(health.body.indicators.map((i: { key: string }) => i.key)).toEqual(['task_completion', 'milestones', 'deadline_adherence', 'budget', 'open_bugs', 'team_workload']);
      expect(health.body.indicators.find((i: { key: string }) => i.key === 'open_bugs').detail).toContain('blocker');
      expect(health.body.warnings).toContain('1 blocker/critical bug open');
    });
  });

  describe('visibility & permissions', () => {
    it('employee sees only projects they belong to and tasks assigned to/reported by them', async () => {
      const mine = (await a.as('post', P).send({ name: 'Visible To Emp', code: 'VIS' }).expect(201)).body;
      const hidden = (await a.as('post', P).send({ name: 'Hidden From Emp', code: 'HID' }).expect(201)).body;
      const assigned = (await a.as('post', T).send({ projectId: mine.id, title: 'For Emma', assigneeId: employee.membershipId }).expect(201)).body;
      const notMine = (await a.as('post', T).send({ projectId: mine.id, title: 'Not for Emma' }).expect(201)).body;
      const hiddenTask = (await a.as('post', T).send({ projectId: hidden.id, title: 'Secret' }).expect(201)).body;

      const projects = await employee.as('get', `${P}?pageSize=100`).expect(200);
      const codes = projects.body.items.map((p: { code: string }) => p.code);
      expect(codes).toContain('VIS');
      expect(codes).not.toContain('HID');
      expect(projects.body.items.find((p: { code: string }) => p.code === 'VIS')).toMatchObject({ myRole: 'MEMBER', canManage: false });
      await employee.as('get', `${P}/${hidden.id}`).expect(404);
      await employee.as('get', `${P}/${hidden.id}/health`).expect(404);

      const tasks = await employee.as('get', `${T}?pageSize=100`).expect(200);
      const ids = tasks.body.items.map((t: { id: string }) => t.id);
      expect(ids).toContain(assigned.id);
      expect(ids).not.toContain(notMine.id);
      expect(ids).not.toContain(hiddenTask.id);
      await employee.as('get', `${T}/${notMine.id}`).expect(404);
      await employee.as('get', `${T}/${hiddenTask.id}`).expect(404);

      // Employees can create tasks in their projects (they become the reporter), not in hidden ones.
      const own = await employee.as('post', T).send({ projectId: mine.id, title: 'Reported by Emma' }).expect(201);
      expect(own.body.reporter.membershipId).toBe(employee.membershipId);
      await employee.as('post', T).send({ projectId: hidden.id, title: 'Nope' }).expect(404);
      await employee.as('post', `${T}/${assigned.id}/move`).send({ status: 'IN_PROGRESS' }).expect(200);

      // Permission checks
      await employee.as('post', P).send({ name: 'Not allowed' }).expect(403);
      await employee.as('patch', `${P}/${mine.id}`).send({ name: 'Renamed' }).expect(403);
      await employee.as('delete', `${T}/${assigned.id}`).expect(403);
      await employee.as('post', `${P}/${mine.id}/milestones`).send({ name: 'Nope' }).expect(403);
    });

    it('isolates tenants: company B cannot read, update or reference company A records', async () => {
      const pa = (await a.as('post', P).send({ name: 'Tenant A Only', code: 'TAO' }).expect(201)).body;
      const ta = (await a.as('post', T).send({ projectId: pa.id, title: 'A task' }).expect(201)).body;
      const ms = (await a.as('post', `${P}/${pa.id}/milestones`).send({ name: 'A milestone' }).expect(201)).body;

      await b.as('get', `${P}/${pa.id}`).expect(404);
      await b.as('patch', `${P}/${pa.id}`).send({ name: 'Hacked' }).expect(404);
      await b.as('delete', `${P}/${pa.id}`).expect(404);
      await b.as('get', `${P}/${pa.id}/health`).expect(404);
      await b.as('get', `${T}/${ta.id}`).expect(404);
      await b.as('patch', `${T}/${ta.id}`).send({ title: 'Hacked' }).expect(404);
      await b.as('post', `${T}/${ta.id}/move`).send({ status: 'DONE' }).expect(404);
      await b.as('post', `${T}/${ta.id}/comments`).send({ body: 'hi' }).expect(404);
      await b.as('patch', `/api/v1/milestones/${ms.id}`).send({ name: 'Hacked' }).expect(404);
      expect((await b.as('get', `${T}?q=TAO-1`).expect(200)).body.total).toBe(0);
      expect((await b.as('get', P).expect(200)).body.items.map((p: { id: string }) => p.id)).not.toContain(pa.id);

      // B cannot create a task in A's project, assign A's member, or link A's task.
      await b.as('post', T).send({ projectId: pa.id, title: 'Injected' }).expect(404);
      const pb = (await b.as('post', P).send({ name: 'Tenant B Project' }).expect(201)).body;
      await b.as('post', T).send({ projectId: pb.id, title: 'x', assigneeId: a.membershipId }).expect(400);
      await b.as('post', P).send({ name: 'Bad manager', managerId: a.membershipId }).expect(400);
      await b.as('post', `${P}/${pb.id}/members`).send({ membershipId: a.membershipId }).expect(400);
      const tb = (await b.as('post', T).send({ projectId: pb.id, title: 'B task' }).expect(201)).body;
      await b.as('post', `${T}/${tb.id}/dependencies`).send({ dependsOnTaskId: ta.id }).expect(400);
      await b.as('patch', `${T}/${tb.id}`).send({ milestoneId: ms.id }).expect(400);

      const after = await a.as('get', `${T}/${ta.id}`).expect(200);
      expect(after.body.title).toBe('A task');
    });

    it('enforces the plan project limit', async () => {
      const c = await registerCompany(app);
      await app.get(Db).tenant(
        async (tx) => {
          const free = await tx.plan.findUniqueOrThrow({ where: { key: 'free' } });
          await tx.subscription.update({ where: { tenantId: c.tenantId }, data: { planId: free.id } });
        },
        { tenantId: c.tenantId },
      );
      const created = [];
      for (let i = 1; i <= 3; i++) created.push((await c.as('post', P).send({ name: `Limited ${i}` }).expect(201)).body);
      const res = await c.as('post', P).send({ name: 'One too many' }).expect(403);
      expect(res.body).toMatchObject({ code: 'PLAN_LIMIT', message: 'Your plan allows 3 active projects. Upgrade your plan or archive a project.' });
      // Cancelled projects don't count towards the limit.
      await c.as('patch', `${P}/${created[0].id}`).send({ status: 'CANCELLED' }).expect(200);
      await c.as('post', P).send({ name: 'Now it fits' }).expect(201);
    });
  });
});
