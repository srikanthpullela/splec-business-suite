import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { addDays, dayInZone } from '../src/modules/agile/agile-math';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

const P = '/api/v1/projects';
const T = '/api/v1/tasks';
const S = '/api/v1/sprints';
const R = '/api/v1/releases';

interface Task {
  id: string;
  key: string;
}
interface Column {
  status: string;
  tasks: Task[];
}

describe('Agile: sprints & releases (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany;
  let b: TestCompany;
  let employee: TestCompany;
  let today: string;

  /** Creates an ACTIVE `employee`-role user in company `co` and logs them in. */
  async function addEmployee(co: TestCompany): Promise<TestCompany> {
    const email = `emp+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    await app.get(Db).tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: co.tenantId, key: 'employee' } });
        const user = await tx.user.create({
          data: { email, firstName: 'Eve', lastName: 'Employee', passwordHash, emailVerifiedAt: new Date() },
        });
        await tx.membership.create({ data: { tenantId: co.tenantId, userId: user.id, roleId: role.id } });
      },
      { tenantId: co.tenantId },
    );
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  const outbox = (co: TestCompany, type: string) =>
    app
      .get(Db)
      .tenant(
        (tx) =>
          tx.outboxEvent.findMany({ where: { tenantId: co.tenantId, type }, orderBy: { createdAt: 'asc' } }),
        { tenantId: co.tenantId },
      );

  const project = async (co: TestCompany, name: string, code: string) =>
    (await co.as('post', P).send({ name, code }).expect(201)).body as { id: string; code: string };
  const task = async (co: TestCompany, projectId: string, body: Record<string, unknown>) =>
    (
      await co
        .as('post', T)
        .send({ projectId, title: `Task ${randomUUID().slice(0, 6)}`, ...body })
        .expect(201)
    ).body as Task;
  const columnIds = (detail: { columns: Column[] }) =>
    detail.columns.flatMap((c) => c.tasks.map((t) => t.id));

  beforeAll(async () => {
    app = await createTestApp();
    a = await registerCompany(app);
    b = await registerCompany(app);
    employee = await addEmployee(a);
    const me = await a.as('get', '/api/v1/auth/me').expect(200);
    today = dayInZone(new Date(), me.body.tenant.timezone);
  });

  afterAll(async () => app.close());

  describe('sprints', () => {
    let proj: { id: string; code: string };
    let other: { id: string; code: string };
    let s1: string;
    let s2: string;
    const t: Record<string, Task> = {};

    beforeAll(async () => {
      proj = await project(a, 'Scrum Project', 'SCR');
      other = await project(a, 'Other Project', 'OTH');
      t.story = await task(a, proj.id, {
        title: 'Checkout',
        type: 'STORY',
        status: 'BACKLOG',
        storyPoints: 5,
        priority: 'HIGHEST',
      });
      t.todo = await task(a, proj.id, { title: 'Cart badge', status: 'TODO', storyPoints: 3 });
      t.doing = await task(a, proj.id, { title: 'Payments API', status: 'IN_PROGRESS', storyPoints: 8 });
      t.bug = await task(a, proj.id, { title: 'Fix rounding', type: 'BUG', status: 'TODO' });
      t.next = await task(a, proj.id, { title: 'Next sprint work', status: 'TODO', storyPoints: 2 });
      t.spare = await task(a, proj.id, {
        title: 'Spare backlog item',
        status: 'BACKLOG',
        storyPoints: 1,
        priority: 'LOW',
      });
      t.done = await task(a, proj.id, { title: 'Already shipped', status: 'DONE', storyPoints: 2 });
      t.foreign = await task(a, other.id, { title: 'Elsewhere', storyPoints: 1 });
    });

    it('creates sprints with default names, validates dates, lists, updates and deletes planned sprints', async () => {
      const first = await a.as('post', S).send({ projectId: proj.id }).expect(201);
      expect(first.body).toMatchObject({
        name: 'Sprint 1',
        status: 'PLANNED',
        committedPoints: null,
        daysLeft: null,
        project: { code: 'SCR' },
      });
      expect(first.body.stats).toEqual({
        totalTasks: 0,
        doneTasks: 0,
        totalPoints: 0,
        donePoints: 0,
        unestimatedTasks: 0,
      });
      expect(first.body.columns.map((c: Column) => c.status)).toEqual([
        'BACKLOG',
        'TODO',
        'IN_PROGRESS',
        'CODE_REVIEW',
        'TESTING',
        'BLOCKED',
        'DONE',
      ]);
      s1 = first.body.id;

      const named = await a
        .as('post', S)
        .send({
          projectId: proj.id,
          name: 'Hardening',
          goal: 'Stabilise',
          startDate: addDays(today, 1),
          endDate: addDays(today, 14),
        })
        .expect(201);
      expect(named.body).toMatchObject({
        name: 'Hardening',
        goal: 'Stabilise',
        startDate: addDays(today, 1),
        endDate: addDays(today, 14),
      });
      const second = await a.as('post', S).send({ projectId: proj.id, name: '' }).expect(201);
      expect(second.body.name).toBe('Sprint 3');
      s2 = second.body.id;

      await a
        .as('post', S)
        .send({ projectId: proj.id, startDate: '2030-02-10', endDate: '2030-02-01' })
        .expect(400);
      await a
        .as('post', S)
        .send({ projectId: proj.id, startDate: '2030-01-01', endDate: '2031-06-01' })
        .expect(400);
      await a.as('post', S).send({ projectId: randomUUID() }).expect(404);

      const list = await a.as('get', `${S}?projectId=${proj.id}&status=PLANNED&sort=createdAt`).expect(200);
      expect(list.body.items.map((s: { name: string }) => s.name)).toEqual([
        'Sprint 1',
        'Hardening',
        'Sprint 3',
      ]);
      expect(list.body.total).toBe(3);

      const renamed = await a
        .as('patch', `${S}/${second.body.id}`)
        .send({ name: 'Sprint 2', goal: 'Ship payments' })
        .expect(200);
      expect(renamed.body).toMatchObject({ name: 'Sprint 2', goal: 'Ship payments' });
      await a
        .as('patch', `${S}/${second.body.id}`)
        .send({ startDate: '2030-03-10', endDate: '2030-03-01' })
        .expect(400);

      await a.as('delete', `${S}/${named.body.id}`).expect(204);
      await a.as('get', `${S}/${named.body.id}`).expect(404);
      const audit = await app
        .get(Db)
        .tenant((tx) => tx.auditLog.findMany({ where: { tenantId: a.tenantId, entityType: 'sprint' } }), {
          tenantId: a.tenantId,
        });
      expect(audit.map((e) => e.action)).toEqual(
        expect.arrayContaining(['sprint.created', 'sprint.updated', 'sprint.deleted']),
      );
    });

    it('plans scope with tasks of the same project only and records the move in task history', async () => {
      const added = await a
        .as('post', `${S}/${s1}/tasks`)
        .send({ taskIds: [t.story.id, t.todo.id, t.doing.id, t.bug.id, t.story.id] })
        .expect(200);
      expect(added.body.stats).toEqual({
        totalTasks: 4,
        doneTasks: 0,
        totalPoints: 16,
        donePoints: 0,
        unestimatedTasks: 1,
      });
      expect(columnIds(added.body).sort()).toEqual([t.story.id, t.todo.id, t.doing.id, t.bug.id].sort());
      expect(added.body.columns.find((c: Column) => c.status === 'BACKLOG').tasks[0]).toMatchObject({
        key: t.story.key,
        sprint: { id: s1, name: 'Sprint 1', status: 'PLANNED' },
      });

      const cross = await a
        .as('post', `${S}/${s1}/tasks`)
        .send({ taskIds: [t.foreign.id] })
        .expect(400);
      expect(cross.body.code).toBe('TASK_OTHER_PROJECT');
      expect(
        (
          await a
            .as('post', `${S}/${s1}/tasks`)
            .send({ taskIds: [t.done.id] })
            .expect(400)
        ).body.code,
      ).toBe('TASK_DONE');
      expect(
        (
          await a
            .as('post', `${S}/${s1}/tasks`)
            .send({ taskIds: [randomUUID()] })
            .expect(400)
        ).body.code,
      ).toBe('INVALID_TASK');
      await a.as('post', `${S}/${s1}/tasks`).send({ taskIds: [] }).expect(400);

      // The planning backlog lists plannable work that is not in a planned/active sprint, by priority.
      const backlog = await a.as('get', `${S}/backlog?projectId=${proj.id}`).expect(200);
      const ids = backlog.body.items.map((i: Task) => i.id);
      expect(ids).toEqual(expect.arrayContaining([t.next.id, t.spare.id]));
      expect(ids).not.toContain(t.story.id);
      expect(ids).not.toContain(t.done.id);
      expect(backlog.body.points).toBe(3);

      // Moving between planned sprints is allowed; removing returns the task to the backlog.
      await a
        .as('post', `${S}/${s2}/tasks`)
        .send({ taskIds: [t.todo.id, t.next.id] })
        .expect(200);
      expect(columnIds((await a.as('get', `${S}/${s1}`).expect(200)).body)).not.toContain(t.todo.id);
      await a
        .as('post', `${S}/${s1}/tasks`)
        .send({ taskIds: [t.todo.id] })
        .expect(200);
      await a.as('delete', `${S}/${s1}/tasks/${t.bug.id}`).expect(204);
      await a.as('delete', `${S}/${s1}/tasks/${t.bug.id}`).expect(404);
      await a
        .as('post', `${S}/${s1}/tasks`)
        .send({ taskIds: [t.bug.id] })
        .expect(200);

      const history = await a.as('get', `${T}/${t.todo.id}/activity`).expect(200);
      expect(
        history.body.find(
          (e: { type: string; data: { changes?: { sprint?: unknown } } }) =>
            e.type === 'UPDATED' && e.data.changes?.sprint,
        ).data.changes.sprint,
      ).toEqual({ from: 'Sprint 2', to: 'Sprint 1' });
    });

    it('starts a sprint: commits story points, pulls backlog items into To do, one active sprint per project', async () => {
      await a
        .as('post', `${S}`)
        .send({ projectId: proj.id, name: 'Empty' })
        .expect(201)
        .then(async (res) => {
          expect(
            (
              await a
                .as('post', `${S}/${res.body.id}/start`)
                .send({ endDate: addDays(today, 7) })
                .expect(400)
            ).body.code,
          ).toBe('SPRINT_EMPTY');
          await a.as('delete', `${S}/${res.body.id}`).expect(204);
        });
      await a.as('post', `${S}/${s1}/start`).send({}).expect(400); // end date required
      await a
        .as('post', `${S}/${s1}/start`)
        .send({ startDate: addDays(today, 1), endDate: addDays(today, 7) })
        .expect(400);
      await a
        .as('post', `${S}/${s1}/start`)
        .send({ endDate: addDays(today, -1) })
        .expect(400);

      const started = await a
        .as('post', `${S}/${s1}/start`)
        .send({ startDate: addDays(today, -2), endDate: addDays(today, 7), goal: 'Take payments' })
        .expect(200);
      expect(started.body).toMatchObject({
        status: 'ACTIVE',
        committedPoints: 16,
        goal: 'Take payments',
        startDate: addDays(today, -2),
        endDate: addDays(today, 7),
        daysLeft: 7,
      });
      expect(started.body.startedAt).toBeTruthy();
      expect((await a.as('get', `${T}/${t.story.id}`).expect(200)).body.status).toBe('TODO');
      expect(started.body.columns.find((c: Column) => c.status === 'BACKLOG').tasks).toHaveLength(0);

      expect(
        (
          await a
            .as('post', `${S}/${s1}/start`)
            .send({ endDate: addDays(today, 7) })
            .expect(409)
        ).body.code,
      ).toBe('SPRINT_NOT_PLANNED');
      const second = await a
        .as('post', `${S}/${s2}/start`)
        .send({ endDate: addDays(today, 14) })
        .expect(409);
      expect(second.body.code).toBe('ACTIVE_SPRINT_EXISTS');

      const events = await outbox(a, 'sprint.started');
      expect(events.find((e) => (e.payload as { sprintId: string }).sprintId === s1)?.payload).toMatchObject({
        committedPoints: 16,
        taskCount: 4,
        projectCode: 'SCR',
      });
      const statusEvents = await outbox(a, 'task.status_changed');
      expect(
        statusEvents.some((e) => (e.payload as { taskId: string; to: string }).taskId === t.story.id),
      ).toBe(true);
    });

    it('burns down remaining points as tasks are completed', async () => {
      const before = await a.as('get', `${S}/${s1}/burndown`).expect(200);
      expect(before.body).toMatchObject({
        status: 'ACTIVE',
        scopePoints: 16,
        completedPoints: 0,
        remainingPoints: 16,
        committedPoints: 16,
        scopeBasis: 'current_membership',
        startDate: addDays(today, -2),
      });
      expect(before.body.days).toHaveLength(10);
      expect(before.body.days[0]).toMatchObject({
        date: addDays(today, -2),
        idealPoints: 16,
        remainingPoints: 16,
        completedPoints: 0,
        scopePoints: 16,
      });
      expect(before.body.days[9]).toMatchObject({
        date: addDays(today, 7),
        idealPoints: 0,
        remainingPoints: null,
      });

      await a.as('post', `${T}/${t.story.id}/move`).send({ status: 'DONE' }).expect(200);
      const after = await a.as('get', `${S}/${s1}/burndown`).expect(200);
      expect(after.body).toMatchObject({ completedPoints: 5, remainingPoints: 11 });
      const remaining = after.body.days.map((d: { remainingPoints: number | null }) => d.remainingPoints);
      expect(remaining.slice(0, 3)).toEqual([16, 16, 11]);
      expect(after.body.days[2]).toMatchObject({ date: today, completedPoints: 5, scopePoints: 16 });
      expect(remaining.slice(3).every((v: number | null) => v === null)).toBe(true);

      const detail = await a.as('get', `${S}/${s1}`).expect(200);
      expect(detail.body.stats).toMatchObject({ doneTasks: 1, donePoints: 5, totalPoints: 16 });
    });

    it('completes the sprint, carrying unfinished work into the next sprint', async () => {
      const bad = await a.as('post', `${S}/${s1}/complete`).send({ moveOpenTasksTo: s1 }).expect(400);
      expect(bad.body.code).toBe('INVALID_SPRINT');
      const elsewhere = (await a.as('post', S).send({ projectId: other.id }).expect(201)).body;
      await a.as('post', `${S}/${s1}/complete`).send({ moveOpenTasksTo: elsewhere.id }).expect(400);

      const done = await a.as('post', `${S}/${s1}/complete`).send({ moveOpenTasksTo: s2 }).expect(200);
      expect(done.body).toMatchObject({
        committedPoints: 16,
        completedPoints: 5,
        completedTasks: 1,
        carriedOver: 3,
        carriedOverPoints: 11,
        movedTo: { type: 'sprint', sprint: { id: s2, name: 'Sprint 2', status: 'PLANNED' } },
        sprint: { id: s1, status: 'COMPLETED', daysLeft: null },
      });
      expect(done.body.sprint.completedAt).toBeTruthy();

      const next = await a.as('get', `${S}/${s2}`).expect(200);
      expect(columnIds(next.body).sort()).toEqual([t.todo.id, t.doing.id, t.bug.id, t.next.id].sort());
      const closed = await a.as('get', `${S}/${s1}`).expect(200);
      expect(closed.body.summary).toEqual({
        committedPoints: 16,
        completedPoints: 5,
        completedTasks: 1,
        carriedOver: 3,
        carriedOverPoints: 11,
      });
      expect(columnIds(closed.body)).toEqual([t.story.id]);

      // The closed sprint's burndown still accounts for the work that was carried over.
      const burndown = await a.as('get', `${S}/${s1}/burndown`).expect(200);
      expect(burndown.body).toMatchObject({
        status: 'COMPLETED',
        scopePoints: 16,
        completedPoints: 5,
        remainingPoints: 11,
      });
      expect(burndown.body.days.find((d: { date: string }) => d.date === today).remainingPoints).toBe(11);

      expect(
        (await outbox(a, 'sprint.completed')).find((e) => (e.payload as { sprintId: string }).sprintId === s1)
          ?.payload,
      ).toMatchObject({
        completedPoints: 5,
        carriedOver: 3,
        movedToSprintId: s2,
      });
      expect((await a.as('post', `${S}/${s1}/complete`).send({}).expect(409)).body.code).toBe(
        'SPRINT_NOT_ACTIVE',
      );
      expect(
        (
          await a
            .as('post', `${S}/${s1}/tasks`)
            .send({ taskIds: [t.spare.id] })
            .expect(409)
        ).body.code,
      ).toBe('SPRINT_COMPLETED');
      await a.as('delete', `${S}/${s1}`).expect(409);
      await a
        .as('patch', `${S}/${s1}`)
        .send({ endDate: addDays(today, 30) })
        .expect(409);
      await a.as('patch', `${S}/${s1}`).send({ name: 'Sprint 1 — payments' }).expect(200);
    });

    it('completes the next sprint into the backlog and reports velocity', async () => {
      const started = await a
        .as('post', `${S}/${s2}/start`)
        .send({ endDate: addDays(today, 14) })
        .expect(200);
      expect(started.body.committedPoints).toBe(13);
      await a.as('post', `${T}/${t.todo.id}/move`).send({ status: 'DONE' }).expect(200);
      await a.as('post', `${T}/${t.next.id}/move`).send({ status: 'DONE' }).expect(200);

      const done = await a.as('post', `${S}/${s2}/complete`).send({ moveOpenTasksTo: 'backlog' }).expect(200);
      expect(done.body).toMatchObject({
        committedPoints: 13,
        completedPoints: 5,
        completedTasks: 2,
        carriedOver: 2,
        carriedOverPoints: 8,
        movedTo: { type: 'backlog' },
      });
      const backlog = await a
        .as('get', `${S}/backlog?projectId=${proj.id}&status=TODO,IN_PROGRESS`)
        .expect(200);
      const ids = backlog.body.items.map((i: { id: string; sprint: unknown }) => i.id);
      expect(ids).toEqual(expect.arrayContaining([t.doing.id, t.bug.id]));
      expect(
        backlog.body.items.find((i: Task & { sprint: unknown }) => i.id === t.doing.id).sprint,
      ).toBeNull();

      const velocity = await a.as('get', `${P}/${proj.id}/velocity?limit=6`).expect(200);
      expect(
        velocity.body.sprints.map((s: { name: string; committedPoints: number; completedPoints: number }) => [
          s.name,
          s.committedPoints,
          s.completedPoints,
        ]),
      ).toEqual([
        ['Sprint 1 — payments', 16, 5],
        ['Sprint 2', 13, 5],
      ]);
      expect(velocity.body).toMatchObject({ projectId: proj.id, average: 5, averageCommitted: 14.5 });
      expect(
        (await a.as('get', `${P}/${proj.id}/velocity?limit=1`).expect(200)).body.sprints.map(
          (s: { name: string }) => s.name,
        ),
      ).toEqual(['Sprint 2']);
      await a.as('get', `${P}/${proj.id}/velocity?limit=0`).expect(400);
    });
  });

  describe('releases', () => {
    let proj: { id: string; code: string };
    let rel: string;
    const t: Record<string, Task> = {};

    beforeAll(async () => {
      proj = await project(a, 'Release Project', 'REL');
      t.feature = await task(a, proj.id, { title: 'Dark mode', type: 'FEATURE', status: 'DONE' });
      t.story = await task(a, proj.id, {
        title: 'Checkout flow',
        type: 'STORY',
        status: 'DONE',
        storyPoints: 8,
      });
      t.improvement = await task(a, proj.id, { title: 'Faster search', type: 'IMPROVEMENT', status: 'DONE' });
      t.chore = await task(a, proj.id, { title: 'Upgrade tooling', type: 'TASK', status: 'DONE' });
      t.bug = await task(a, proj.id, { title: 'Fix crash on login', type: 'BUG', status: 'DONE' });
      t.support = await task(a, proj.id, { title: 'Export data for ACME', type: 'SUPPORT', status: 'DONE' });
      t.open = await task(a, proj.id, { title: 'Flaky upload', type: 'BUG', status: 'IN_PROGRESS' });
    });

    it('creates releases, manages scope and generates a grouped changelog', async () => {
      const created = await a
        .as('post', R)
        .send({
          projectId: proj.id,
          name: 'Spring launch',
          version: '1.0.0',
          targetDate: addDays(today, 30),
          description: 'First public release',
        })
        .expect(201);
      expect(created.body).toMatchObject({
        name: 'Spring launch',
        version: '1.0.0',
        status: 'PLANNED',
        overdue: false,
        tasks: [],
        changelog: '',
        notes: null,
      });
      expect(created.body.stats).toEqual({
        totalTasks: 0,
        doneTasks: 0,
        totalPoints: 0,
        donePoints: 0,
        progress: 0,
      });
      rel = created.body.id;
      expect(
        (await a.as('post', R).send({ projectId: proj.id, name: 'spring LAUNCH' }).expect(409)).body.code,
      ).toBe('RELEASE_NAME_TAKEN');

      const all = [t.feature, t.story, t.improvement, t.chore, t.bug, t.support, t.open].map((x) => x.id);
      const added = await a.as('post', `${R}/${rel}/tasks`).send({ taskIds: all }).expect(200);
      expect(added.body.stats).toEqual({
        totalTasks: 7,
        doneTasks: 6,
        totalPoints: 8,
        donePoints: 8,
        progress: 86,
      });
      expect(added.body.openTasks.map((o: Task) => o.key)).toEqual([t.open.key]);
      expect(added.body.changelog).toBe(
        [
          '## ✨ Features',
          `- ${t.feature.key}: Dark mode`,
          `- ${t.story.key}: Checkout flow`,
          '',
          '## 🛠 Improvements',
          `- ${t.improvement.key}: Faster search`,
          `- ${t.chore.key}: Upgrade tooling`,
          '',
          '## 🐞 Bug fixes',
          `- ${t.bug.key}: Fix crash on login`,
          '',
          '## 🙋 Support',
          `- ${t.support.key}: Export data for ACME`,
        ].join('\n'),
      );

      const foreignProject = await project(a, 'Unrelated', 'UNR');
      const foreign = await task(a, foreignProject.id, { title: 'Not here' });
      expect(
        (
          await a
            .as('post', `${R}/${rel}/tasks`)
            .send({ taskIds: [foreign.id] })
            .expect(400)
        ).body.code,
      ).toBe('TASK_OTHER_PROJECT');

      const list = await a.as('get', `${R}?projectId=${proj.id}`).expect(200);
      expect(list.body.items).toEqual([
        expect.objectContaining({ id: rel, stats: expect.objectContaining({ progress: 86 }) }),
      ]);

      const extra = await task(a, proj.id, { title: 'Candidate' });
      const candidates = await a.as('get', `${R}/${rel}/candidates?q=candidate`).expect(200);
      expect(candidates.body.items.map((c: Task) => c.id)).toEqual([extra.id]);
      expect(
        (await a.as('get', `${R}/${rel}/candidates`).expect(200)).body.items.map((c: Task) => c.id),
      ).not.toContain(t.bug.id);

      await a.as('delete', `${R}/${rel}/tasks/${t.open.id}`).expect(204);
      await a
        .as('post', `${R}/${rel}/tasks`)
        .send({ taskIds: [t.open.id] })
        .expect(200);
      const history = await a.as('get', `${T}/${t.open.id}/activity`).expect(200);
      expect(
        history.body.some(
          (e: { data: { changes?: { release?: { to: string } } } }) =>
            e.data?.changes?.release?.to === 'Spring launch',
        ),
      ).toBe(true);
    });

    it('releases only when every task is done unless forced, then locks the version', async () => {
      const blocked = await a.as('post', `${R}/${rel}/release`).send({}).expect(409);
      expect(blocked.body).toMatchObject({ code: 'RELEASE_HAS_OPEN_TASKS', details: { openTaskCount: 1 } });
      expect(blocked.body.details.openTasks.map((o: Task) => o.key)).toEqual([t.open.key]);

      const released = await a.as('post', `${R}/${rel}/release`).send({ force: true }).expect(200);
      expect(released.body).toMatchObject({ status: 'RELEASED', overdue: false });
      expect(released.body.releasedAt).toBeTruthy();
      expect(released.body.notes).toBe(released.body.changelog);
      expect(released.body.notes).toContain(`- ${t.bug.key}: Fix crash on login`);
      expect(released.body.openTasks.map((o: Task) => o.key)).toEqual([t.open.key]);

      const events = await outbox(a, 'release.released');
      expect(
        events.find((e) => (e.payload as { releaseId: string }).releaseId === rel)?.payload,
      ).toMatchObject({
        name: 'Spring launch',
        version: '1.0.0',
        openTaskCount: 1,
        doneTaskCount: 6,
        projectCode: 'REL',
      });

      expect((await a.as('post', `${R}/${rel}/release`).send({ force: true }).expect(409)).body.code).toBe(
        'RELEASE_ALREADY_RELEASED',
      );
      expect(
        (
          await a
            .as('post', `${R}/${rel}/tasks`)
            .send({ taskIds: [t.open.id] })
            .expect(409)
        ).body.code,
      ).toBe('RELEASE_RELEASED');
      await a.as('delete', `${R}/${rel}/tasks/${t.open.id}`).expect(409);
      await a.as('delete', `${R}/${rel}`).expect(409);
      await a.as('patch', `${R}/${rel}`).send({ name: 'Renamed' }).expect(409);
      const edited = await a
        .as('patch', `${R}/${rel}`)
        .send({ description: 'Shipped to all customers', notes: 'Hand-edited notes' })
        .expect(200);
      expect(edited.body).toMatchObject({
        description: 'Shipped to all customers',
        notes: 'Hand-edited notes',
        status: 'RELEASED',
      });

      // Shipped work cannot be pulled into another release; custom notes are kept as written.
      const next = (
        await a.as('post', R).send({ projectId: proj.id, name: 'Summer', version: '1.1.0' }).expect(201)
      ).body;
      expect(
        (
          await a
            .as('post', `${R}/${next.id}/tasks`)
            .send({ taskIds: [t.bug.id] })
            .expect(400)
        ).body.code,
      ).toBe('TASK_ALREADY_RELEASED');
      const fix = await task(a, proj.id, { title: 'Hotfix', type: 'BUG', status: 'DONE' });
      await a
        .as('post', `${R}/${next.id}/tasks`)
        .send({ taskIds: [fix.id] })
        .expect(200);
      const custom = await a
        .as('post', `${R}/${next.id}/release`)
        .send({ notes: 'Bug fixes and stability.' })
        .expect(200);
      expect(custom.body).toMatchObject({
        status: 'RELEASED',
        notes: 'Bug fixes and stability.',
        openTasks: [],
      });

      const cancelled = (
        await a.as('post', R).send({ projectId: proj.id, name: 'Abandoned', status: 'CANCELLED' }).expect(201)
      ).body;
      expect(
        (await a.as('post', `${R}/${cancelled.id}/release`).send({ force: true }).expect(409)).body.code,
      ).toBe('RELEASE_CANCELLED');
      await a.as('delete', `${R}/${cancelled.id}`).expect(204);
    });
  });

  describe('visibility & permissions', () => {
    it('employees see sprints and releases of their projects only and cannot manage them', async () => {
      const mine = await project(a, 'Visible Agile', 'VAG');
      const hidden = await project(a, 'Hidden Agile', 'HAG');
      await a.as('post', `${P}/${mine.id}/members`).send({ membershipId: employee.membershipId }).expect(201);
      const assigned = await task(a, mine.id, {
        title: 'For Eve',
        assigneeId: employee.membershipId,
        storyPoints: 3,
      });
      const notMine = await task(a, mine.id, { title: 'Not for Eve', storyPoints: 5 });
      const secret = await task(a, hidden.id, { title: 'Secret' });

      const visibleSprint = (await a.as('post', S).send({ projectId: mine.id }).expect(201)).body;
      await a
        .as('post', `${S}/${visibleSprint.id}/tasks`)
        .send({ taskIds: [assigned.id, notMine.id] })
        .expect(200);
      const hiddenSprint = (await a.as('post', S).send({ projectId: hidden.id }).expect(201)).body;
      await a
        .as('post', `${S}/${hiddenSprint.id}/tasks`)
        .send({ taskIds: [secret.id] })
        .expect(200);
      const visibleRelease = (
        await a.as('post', R).send({ projectId: mine.id, name: 'Visible 1.0' }).expect(201)
      ).body;
      const hiddenRelease = (
        await a.as('post', R).send({ projectId: hidden.id, name: 'Hidden 1.0' }).expect(201)
      ).body;

      const sprints = await employee.as('get', `${S}?pageSize=100`).expect(200);
      expect(sprints.body.items.map((s: { id: string }) => s.id)).toEqual([visibleSprint.id]);
      const detail = await employee.as('get', `${S}/${visibleSprint.id}`).expect(200);
      expect(columnIds(detail.body)).toEqual([assigned.id]);
      expect(detail.body).toMatchObject({ hiddenTaskCount: 1, stats: { totalTasks: 2, totalPoints: 8 } });
      await employee.as('get', `${S}/${visibleSprint.id}/burndown`).expect(200);
      await employee.as('get', `${P}/${mine.id}/velocity`).expect(200);

      await employee.as('get', `${S}/${hiddenSprint.id}`).expect(404);
      await employee.as('get', `${S}/${hiddenSprint.id}/burndown`).expect(404);
      await employee.as('get', `${S}?projectId=${hidden.id}`).expect(404);
      await employee.as('get', `${S}/backlog?projectId=${hidden.id}`).expect(404);
      await employee.as('get', `${P}/${hidden.id}/velocity`).expect(404);

      const releases = await employee.as('get', `${R}?pageSize=100`).expect(200);
      expect(releases.body.items.map((r: { id: string }) => r.id)).toEqual([visibleRelease.id]);
      await employee.as('get', `${R}/${hiddenRelease.id}`).expect(404);

      // Managing requires sprints.manage / releases.manage.
      await employee.as('post', S).send({ projectId: mine.id }).expect(403);
      await employee.as('patch', `${S}/${visibleSprint.id}`).send({ name: 'Mine now' }).expect(403);
      await employee
        .as('post', `${S}/${visibleSprint.id}/tasks`)
        .send({ taskIds: [assigned.id] })
        .expect(403);
      await employee
        .as('post', `${S}/${visibleSprint.id}/start`)
        .send({ endDate: addDays(today, 7) })
        .expect(403);
      await employee.as('delete', `${S}/${visibleSprint.id}`).expect(403);
      await employee.as('post', R).send({ projectId: mine.id, name: 'Nope' }).expect(403);
      await employee.as('post', `${R}/${visibleRelease.id}/release`).send({ force: true }).expect(403);
      expect((await a.as('get', `${S}/${visibleSprint.id}`).expect(200)).body.status).toBe('PLANNED');
    });

    it('isolates tenants: company B cannot read, change or reference company A sprints, releases or tasks', async () => {
      const pa = await project(a, 'Tenant A Agile', 'TAA');
      const ta = await task(a, pa.id, { title: 'A task', storyPoints: 2 });
      const sa = (await a.as('post', S).send({ projectId: pa.id }).expect(201)).body;
      const ra = (await a.as('post', R).send({ projectId: pa.id, name: 'A release' }).expect(201)).body;

      await b.as('get', `${S}/${sa.id}`).expect(404);
      await b.as('patch', `${S}/${sa.id}`).send({ name: 'Hacked' }).expect(404);
      await b.as('delete', `${S}/${sa.id}`).expect(404);
      await b
        .as('post', `${S}/${sa.id}/tasks`)
        .send({ taskIds: [ta.id] })
        .expect(404);
      await b
        .as('post', `${S}/${sa.id}/start`)
        .send({ endDate: addDays(today, 7) })
        .expect(404);
      await b.as('get', `${S}/${sa.id}/burndown`).expect(404);
      await b.as('get', `${S}?projectId=${pa.id}`).expect(404);
      await b.as('get', `${P}/${pa.id}/velocity`).expect(404);
      await b.as('post', S).send({ projectId: pa.id }).expect(404);
      await b.as('get', `${R}/${ra.id}`).expect(404);
      await b.as('patch', `${R}/${ra.id}`).send({ name: 'Hacked' }).expect(404);
      await b.as('post', `${R}/${ra.id}/release`).send({ force: true }).expect(404);
      await b.as('post', R).send({ projectId: pa.id, name: 'Injected' }).expect(404);
      expect((await b.as('get', S).expect(200)).body.items.map((s: { id: string }) => s.id)).not.toContain(
        sa.id,
      );
      expect((await b.as('get', R).expect(200)).body.items.map((r: { id: string }) => r.id)).not.toContain(
        ra.id,
      );

      // B's own sprint / release cannot reference A's tasks or sprints.
      const pb = await project(b, 'Tenant B Agile', 'TBA');
      const tb = await task(b, pb.id, { title: 'B task' });
      const sb = (await b.as('post', S).send({ projectId: pb.id }).expect(201)).body;
      const rb = (await b.as('post', R).send({ projectId: pb.id, name: 'B release' }).expect(201)).body;
      expect(
        (
          await b
            .as('post', `${S}/${sb.id}/tasks`)
            .send({ taskIds: [ta.id] })
            .expect(400)
        ).body.code,
      ).toBe('INVALID_TASK');
      expect(
        (
          await b
            .as('post', `${R}/${rb.id}/tasks`)
            .send({ taskIds: [ta.id] })
            .expect(400)
        ).body.code,
      ).toBe('INVALID_TASK');
      await b
        .as('post', `${S}/${sb.id}/tasks`)
        .send({ taskIds: [tb.id] })
        .expect(200);
      await b
        .as('post', `${S}/${sb.id}/start`)
        .send({ endDate: addDays(today, 7) })
        .expect(200);
      expect(
        (await b.as('post', `${S}/${sb.id}/complete`).send({ moveOpenTasksTo: sa.id }).expect(400)).body.code,
      ).toBe('INVALID_SPRINT');

      const untouched = await a.as('get', `${S}/${sa.id}`).expect(200);
      expect(untouched.body).toMatchObject({ name: 'Sprint 1', stats: { totalTasks: 0 } });
      expect((await a.as('get', `${T}/${ta.id}`).expect(200)).body.status).toBe('TODO');
    });
  });
});
