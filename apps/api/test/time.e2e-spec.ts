import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { zonedIsoDate } from '@splec/shared';
import { PasswordService } from '../src/core/auth/password.service';
import { Db, type Tx } from '../src/core/db/db.service';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

const TM = '/api/v1/time';
const P = '/api/v1/projects';
const T = '/api/v1/tasks';

// Fixed past weeks (Mondays) keep each scenario isolated and deterministic (company timezone: Asia/Kolkata).
const W_ENTRIES = '2025-02-03';
const W_SHEET = '2025-03-03';
const W_LEAD = '2025-03-10';
const W_OWNER = '2025-03-17';
const W_REPORT = '2025-04-07';
const W_PERMS = '2025-05-05';

interface Ref {
  id: string;
  code: string;
}

describe('Time tracking (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany; // owner of company A
  let b: TestCompany; // owner of company B
  let emp: TestCompany; // employee in A
  let lead: TestCompany; // team lead in A, LEAD on the tracked project
  let outsider: TestCompany; // team lead in A who manages nothing
  let pm: TestCompany; // project manager in A (time.view_all + time.approve, no rate access)
  let rep: TestCompany; // employee with rates, used for reports
  let project: Ref; // TIME_AND_MATERIALS
  let internal: Ref; // NON_BILLABLE
  let task: { id: string; key: string };

  const db = <T>(co: TestCompany, fn: (tx: Tx) => Promise<T>) =>
    app.get(Db).tenant(fn, { tenantId: co.tenantId });
  const outbox = (co: TestCompany, type: string) =>
    db(co, (tx) => tx.outboxEvent.findMany({ where: { tenantId: co.tenantId, type } }));
  const notifications = async (co: TestCompany, member: TestCompany, type: string, timesheetId?: string) => {
    const rows = await db(co, (tx) =>
      tx.notification.findMany({ where: { tenantId: co.tenantId, recipientId: member.membershipId, type } }),
    );
    return timesheetId
      ? rows.filter((n) => (n.data as { timesheetId?: string } | null)?.timesheetId === timesheetId)
      : rows;
  };
  const taskHours = async (id: string) =>
    (await a.as('get', `${T}/${id}`).expect(200)).body.actualHours as string | null;

  /** Creates an ACTIVE member with a system role (optionally with an employee profile and rates) and logs them in. */
  async function addMember(
    co: TestCompany,
    roleKey: string,
    firstName: string,
    rates?: { billable: number; cost: number },
  ): Promise<TestCompany> {
    const email = `${firstName.toLowerCase()}+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    await db(co, async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { tenantId: co.tenantId, key: roleKey } });
      const user = await tx.user.create({
        data: { email, firstName, lastName: 'Tester', passwordHash, emailVerifiedAt: new Date() },
      });
      const m = await tx.membership.create({
        data: { tenantId: co.tenantId, userId: user.id, roleId: role.id },
      });
      if (rates) {
        await tx.employeeProfile.create({
          data: {
            tenantId: co.tenantId,
            membershipId: m.id,
            billableRatePerHour: rates.billable,
            costRatePerHour: rates.cost,
            weeklyCapacityHours: 40,
          },
        });
      }
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  const log = (co: TestCompany, body: Record<string, unknown>, status = 201) =>
    co.as('post', `${TM}/entries`).send(body).expect(status);

  beforeAll(async () => {
    app = await createTestApp();
    a = await registerCompany(app);
    b = await registerCompany(app);
    emp = await addMember(a, 'employee', 'Emma');
    lead = await addMember(a, 'team_lead', 'Leo');
    outsider = await addMember(a, 'team_lead', 'Olga');
    pm = await addMember(a, 'project_manager', 'Pia');
    rep = await addMember(a, 'employee', 'Riya', { billable: 2000, cost: 800 });

    project = (
      await a
        .as('post', P)
        .send({ name: 'Tracked Work', code: 'TRK', billingType: 'TIME_AND_MATERIALS' })
        .expect(201)
    ).body;
    internal = (
      await a.as('post', P).send({ name: 'Internal', code: 'INT', billingType: 'NON_BILLABLE' }).expect(201)
    ).body;
    for (const [m, role] of [
      [emp, 'MEMBER'],
      [lead, 'LEAD'],
      [rep, 'MEMBER'],
    ] as const) {
      await a
        .as('post', `${P}/${project.id}/members`)
        .send({ membershipId: m.membershipId, role })
        .expect(201);
      await a
        .as('post', `${P}/${internal.id}/members`)
        .send({ membershipId: m.membershipId, role: 'MEMBER' })
        .expect(201);
    }
    task = (
      await a
        .as('post', T)
        .send({ projectId: project.id, title: 'Build API', assigneeId: emp.membershipId, estimateHours: 4 })
        .expect(201)
    ).body;
  });

  afterAll(async () => app.close());

  describe('timer', () => {
    it('starts, switches and stops a timer — only one runs at a time', async () => {
      const timerTask = (
        await a
          .as('post', T)
          .send({ projectId: project.id, title: 'Timer task', assigneeId: emp.membershipId })
          .expect(201)
      ).body;
      expect((await emp.as('get', `${TM}/timer`).expect(200)).body).toMatchObject({
        running: null,
        stopped: null,
        warning: null,
      });

      const first = await emp
        .as('post', `${TM}/timer/start`)
        .send({ taskId: timerTask.id, description: 'API work' })
        .expect(200);
      expect(first.body.running).toMatchObject({
        isRunning: true,
        durationMinutes: null,
        endedAt: null,
        isBillable: true,
        description: 'API work',
      });
      expect(first.body.running.project.id).toBe(project.id); // the task implies its project
      expect(first.body.running.task).toMatchObject({ id: timerTask.id, key: timerTask.key });
      expect(first.body.stopped).toBeNull();

      const second = await emp.as('post', `${TM}/timer/start`).send({ projectId: internal.id }).expect(200);
      expect(second.body.stopped).toMatchObject({
        id: first.body.running.id,
        isRunning: false,
        durationMinutes: 1,
      });
      expect(second.body.running).toMatchObject({ isRunning: true, isBillable: false }); // NON_BILLABLE project
      const running = await db(a, (tx) =>
        tx.timeEntry.count({ where: { membershipId: emp.membershipId, endedAt: null } }),
      );
      expect(running).toBe(1);
      expect((await emp.as('get', `${TM}/timer`).expect(200)).body.running.id).toBe(second.body.running.id);

      const stopped = await emp.as('post', `${TM}/timer/stop`).expect(200);
      expect(stopped.body).toMatchObject({
        running: null,
        warning: null,
        stopped: { id: second.body.running.id, durationMinutes: 1 },
      });
      expect(stopped.body.stopped.endedAt).toBeTruthy();
      const again = await emp.as('post', `${TM}/timer/stop`).expect(409);
      expect(again.body.code).toBe('NO_RUNNING_TIMER');
      expect(await taskHours(timerTask.id)).toBe('0.02'); // 1 minute
    });

    it('caps forgotten timers at 16 hours with a warning', async () => {
      const started = await emp
        .as('post', `${TM}/timer/start`)
        .send({ description: 'Forgot to stop' })
        .expect(200);
      const id = started.body.running.id as string;
      const startedAt = new Date(Date.now() - 20 * 3600_000);
      await db(a, (tx) => tx.timeEntry.update({ where: { id }, data: { startedAt } }));
      expect((await emp.as('get', `${TM}/timer`).expect(200)).body.warning).toMatch(/more than 16 hours/);

      const stopped = await emp.as('post', `${TM}/timer/stop`).expect(200);
      expect(stopped.body.stopped.durationMinutes).toBe(960);
      expect(stopped.body.warning).toMatch(/capped at 16h/);
      expect(new Date(stopped.body.stopped.endedAt).getTime() - startedAt.getTime()).toBe(16 * 3600_000);
      await emp.as('delete', `${TM}/entries/${id}`).expect(204);
    });

    it('cannot start a timer in a week that has been submitted', async () => {
      const today = zonedIsoDate(new Date(), 'Asia/Kolkata');
      const sheet = await emp.as('post', `${TM}/timesheets/${today}/submit`).expect(200);
      expect(sheet.body.status).toBe('SUBMITTED');
      const res = await emp.as('post', `${TM}/timer/start`).send({}).expect(409);
      expect(res.body.code).toBe('TIMESHEET_LOCKED');
      // members can withdraw their own submitted week
      expect((await emp.as('post', `${TM}/timesheets/${sheet.body.id}/reopen`).expect(200)).body.status).toBe(
        'DRAFT',
      );
    });
  });

  describe('manual entries', () => {
    it('logs time with clock ranges or durations; billable defaults follow the project', async () => {
      const ranged = await log(emp, {
        date: W_ENTRIES,
        startTime: '09:00',
        endTime: '10:30',
        taskId: task.id,
        description: 'Design review',
      });
      expect(ranged.body).toMatchObject({
        date: W_ENTRIES,
        weekStart: W_ENTRIES,
        startTime: '09:00',
        endTime: '10:30',
        durationMinutes: 90,
        isBillable: true,
        isRunning: false,
        locked: false,
        canEdit: true,
        description: 'Design review',
        project: { id: project.id, code: 'TRK' },
        task: { id: task.id, key: task.key },
      });
      expect(ranged.body.startedAt).toBe('2025-02-03T03:30:00.000Z'); // 09:00 in Asia/Kolkata

      const internalTime = await log(emp, {
        date: '2025-02-04',
        durationMinutes: 45,
        projectId: internal.id,
      });
      expect(internalTime.body).toMatchObject({
        durationMinutes: 45,
        isBillable: false,
        startTime: null,
        endTime: null,
        task: null,
      });
      const loose = await log(emp, { date: '2025-02-04', durationMinutes: 30 });
      expect(loose.body).toMatchObject({ project: null, isBillable: true });
      const override = await log(emp, {
        date: '2025-02-05',
        durationMinutes: 15,
        projectId: project.id,
        isBillable: false,
      });
      expect(override.body.isBillable).toBe(false);

      const list = await emp
        .as('get', `${TM}/entries?from=${W_ENTRIES}&to=2025-02-09&sort=startedAt`)
        .expect(200);
      expect(list.body.total).toBe(4);
      expect(list.body.items.map((e: { durationMinutes: number }) => e.durationMinutes)).toEqual([
        90, 45, 30, 15,
      ]);
      expect(
        (await emp.as('get', `${TM}/entries?from=${W_ENTRIES}&to=2025-02-09&billable=false`).expect(200)).body
          .total,
      ).toBe(2);
      expect(
        (
          await emp
            .as('get', `${TM}/entries?projectId=${internal.id}&from=${W_ENTRIES}&to=2025-02-09`)
            .expect(200)
        ).body.total,
      ).toBe(1);
      expect(
        (await emp.as('get', `${TM}/entries?projectId=none&from=${W_ENTRIES}&to=2025-02-09`).expect(200)).body
          .total,
      ).toBe(1);
    });

    it('validates times, dates, references and the 24h daily limit', async () => {
      expect((await log(emp, { date: W_ENTRIES, startTime: '10:00', endTime: '09:00' }, 400)).body.code).toBe(
        'VALIDATION_ERROR',
      );
      await log(emp, { date: W_ENTRIES }, 400);
      await log(emp, { date: W_ENTRIES, startTime: '09:00', endTime: '10:00', durationMinutes: 60 }, 400);
      await log(emp, { date: W_ENTRIES, durationMinutes: 1441 }, 400);
      expect((await log(emp, { date: '2999-01-01', durationMinutes: 10 }, 400)).body.code).toBe(
        'FUTURE_DATE',
      );
      expect(
        (
          await log(
            emp,
            { date: W_ENTRIES, durationMinutes: 10, projectId: internal.id, taskId: task.id },
            400,
          )
        ).body.code,
      ).toBe('INVALID_REFERENCE');
      await log(emp, { date: W_ENTRIES, durationMinutes: 10, taskId: randomUUID() }, 404);

      const full = await log(emp, { date: '2025-02-06', durationMinutes: 1440 });
      expect((await log(emp, { date: '2025-02-06', durationMinutes: 1 }, 400)).body.code).toBe('DAILY_LIMIT');
      await emp.as('delete', `${TM}/entries/${full.body.id}`).expect(204);
    });

    it('keeps task actual hours in sync with logged time', async () => {
      const t1 = (
        await a
          .as('post', T)
          .send({ projectId: project.id, title: 'Sync A', assigneeId: emp.membershipId, estimateHours: 2 })
          .expect(201)
      ).body;
      const t2 = (
        await a
          .as('post', T)
          .send({ projectId: project.id, title: 'Sync B', assigneeId: emp.membershipId })
          .expect(201)
      ).body;
      const e1 = await log(emp, { date: '2025-02-07', startTime: '13:00', endTime: '14:30', taskId: t1.id });
      expect(await taskHours(t1.id)).toBe('1.50');
      const e2 = await log(emp, { date: '2025-02-07', durationMinutes: 30, taskId: t1.id });
      expect(await taskHours(t1.id)).toBe('2.00');

      const edited = await emp
        .as('patch', `${TM}/entries/${e1.body.id}`)
        .send({ durationMinutes: 60 })
        .expect(200);
      expect(edited.body).toMatchObject({ durationMinutes: 60, startTime: null });
      expect(await taskHours(t1.id)).toBe('1.50');

      const moved = await emp.as('patch', `${TM}/entries/${e2.body.id}`).send({ taskId: t2.id }).expect(200);
      expect(moved.body.task.id).toBe(t2.id);
      expect(await taskHours(t1.id)).toBe('1.00');
      expect(await taskHours(t2.id)).toBe('0.50');

      const shifted = await emp
        .as('patch', `${TM}/entries/${e2.body.id}`)
        .send({ date: '2025-02-08' })
        .expect(200);
      expect(shifted.body).toMatchObject({ date: '2025-02-08', durationMinutes: 30 });

      await emp.as('delete', `${TM}/entries/${e2.body.id}`).expect(204);
      expect(await taskHours(t2.id)).toBeNull();
      expect(await taskHours(t1.id)).toBe('1.00');
    });
  });

  describe('timesheets & approvals', () => {
    let sheetId: string;
    let entryIds: string[];

    it('builds the week grid in the company timezone', async () => {
      entryIds = [
        (await log(emp, { date: W_SHEET, startTime: '09:00', endTime: '11:00', taskId: task.id })).body.id,
        (await log(emp, { date: '2025-03-04', durationMinutes: 60, projectId: internal.id })).body.id,
        (await log(emp, { date: '2025-03-05', durationMinutes: 30 })).body.id,
      ];
      const sheet = await emp.as('get', `${TM}/timesheets/2025-03-05`).expect(200); // any day of the week works
      expect(sheet.body).toMatchObject({
        id: null,
        weekStart: W_SHEET,
        weekEnd: '2025-03-09',
        timezone: 'Asia/Kolkata',
        status: 'DRAFT',
        totalMinutes: 210,
        billableMinutes: 150,
        nonBillableMinutes: 60,
        entryCount: 3,
        isMine: true,
        locked: false,
        canSubmit: true,
        canDecide: false,
      });
      expect(sheet.body.days.map((d: { minutes: number }) => d.minutes)).toEqual([120, 60, 30, 0, 0, 0, 0]);
      expect(sheet.body.rows).toEqual([
        {
          project: { id: internal.id, code: 'INT', name: 'Internal' },
          minutes: [0, 60, 0, 0, 0, 0, 0],
          totalMinutes: 60,
          billableMinutes: 0,
        },
        {
          project: { id: project.id, code: 'TRK', name: 'Tracked Work' },
          minutes: [120, 0, 0, 0, 0, 0, 0],
          totalMinutes: 120,
          billableMinutes: 120,
        },
        { project: null, minutes: [0, 0, 30, 0, 0, 0, 0], totalMinutes: 30, billableMinutes: 30 },
      ]);
      expect(sheet.body.entries).toHaveLength(3);
    });

    it('submitting locks the week; empty weeks cannot be submitted', async () => {
      const submitted = await emp.as('post', `${TM}/timesheets/${W_SHEET}/submit`).expect(200);
      expect(submitted.body).toMatchObject({
        status: 'SUBMITTED',
        totalMinutes: 210,
        billableMinutes: 150,
        locked: true,
        canSubmit: false,
      });
      sheetId = submitted.body.id;
      expect(
        submitted.body.entries.every((e: { locked: boolean; canEdit: boolean }) => e.locked && !e.canEdit),
      ).toBe(true);
      const linked = await db(a, (tx) => tx.timeEntry.count({ where: { timesheetId: sheetId } }));
      expect(linked).toBe(3);

      const patch = await emp
        .as('patch', `${TM}/entries/${entryIds[0]}`)
        .send({ description: 'Late edit' })
        .expect(409);
      expect(patch.body.code).toBe('TIMESHEET_LOCKED');
      await emp.as('delete', `${TM}/entries/${entryIds[1]}`).expect(409);
      await log(emp, { date: '2025-03-06', durationMinutes: 15 }, 409);
      const outside = await log(emp, { date: '2025-03-12', durationMinutes: 15 });
      await emp.as('patch', `${TM}/entries/${outside.body.id}`).send({ date: '2025-03-06' }).expect(409); // cannot move time into a locked week
      await emp.as('delete', `${TM}/entries/${outside.body.id}`).expect(204);
      expect((await emp.as('post', `${TM}/timesheets/${W_SHEET}/submit`).expect(409)).body.code).toBe(
        'TIMESHEET_LOCKED',
      );
      expect((await emp.as('post', `${TM}/timesheets/2025-02-24/submit`).expect(400)).body.code).toBe(
        'EMPTY_TIMESHEET',
      );

      const events = await outbox(a, 'timesheet.submitted');
      expect(events.some((e) => (e.payload as { timesheetId: string }).timesheetId === sheetId)).toBe(true);
      expect(await notifications(a, lead, 'timesheet.submitted', sheetId)).toHaveLength(1); // LEAD on a project with time this week
    });

    it('scopes approvals to managed projects and forbids self-approval', async () => {
      const pending = await lead.as('get', `${TM}/approvals`).expect(200);
      const mine = pending.body.find((s: { id: string }) => s.id === sheetId);
      expect(mine).toMatchObject({
        status: 'SUBMITTED',
        totalMinutes: 210,
        billableMinutes: 150,
        entryCount: 3,
        member: { membershipId: emp.membershipId },
      });
      expect(mine.projects.map((p: { code: string }) => p.code)).toEqual(['INT', 'TRK']);
      const detail = await lead
        .as('get', `${TM}/timesheets/${W_SHEET}?memberId=${emp.membershipId}`)
        .expect(200);
      expect(detail.body).toMatchObject({ isMine: false, canDecide: true, canSubmit: false });

      expect((await outsider.as('get', `${TM}/approvals`).expect(200)).body).toEqual([]);
      expect((await outsider.as('post', `${TM}/timesheets/${sheetId}/approve`).expect(403)).body.code).toBe(
        'OUT_OF_SCOPE',
      );
      await outsider.as('get', `${TM}/timesheets/${W_SHEET}?memberId=${emp.membershipId}`).expect(403);
      await emp.as('post', `${TM}/timesheets/${sheetId}/approve`).expect(403); // employees cannot approve

      await log(lead, { date: W_LEAD, durationMinutes: 120, projectId: project.id });
      const own = await lead.as('post', `${TM}/timesheets/${W_LEAD}/submit`).expect(200);
      expect(own.body.canDecide).toBe(false);
      expect((await lead.as('post', `${TM}/timesheets/${own.body.id}/approve`).expect(403)).body.code).toBe(
        'SELF_APPROVAL',
      );
      expect(
        (await pm.as('get', `${TM}/approvals`).expect(200)).body.map((s: { id: string }) => s.id),
      ).toEqual(expect.arrayContaining([sheetId, own.body.id]));

      // The company owner is the only one allowed to approve their own timesheet.
      await log(a, { date: W_OWNER, durationMinutes: 60 });
      const ownerSheet = await a.as('post', `${TM}/timesheets/${W_OWNER}/submit`).expect(200);
      expect(
        (await a.as('post', `${TM}/timesheets/${ownerSheet.body.id}/approve`).expect(200)).body.status,
      ).toBe('APPROVED');
    });

    it('rejects with a reason, then approves the resubmitted week', async () => {
      await lead.as('post', `${TM}/timesheets/${sheetId}/reject`).send({}).expect(400);
      const rejected = await lead
        .as('post', `${TM}/timesheets/${sheetId}/reject`)
        .send({ reason: 'Please split the design review by task' })
        .expect(200);
      expect(rejected.body).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'Please split the design review by task',
        decidedBy: { membershipId: lead.membershipId },
      });
      const [n] = await notifications(a, emp, 'timesheet.rejected', sheetId);
      expect(n).toMatchObject({ link: `/time?tab=timesheet&week=${W_SHEET}` });
      expect(n!.body).toContain('Please split the design review by task');

      const view = await emp.as('get', `${TM}/timesheets/${W_SHEET}`).expect(200);
      expect(view.body).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'Please split the design review by task',
        locked: false,
        canSubmit: true,
      });
      await emp
        .as('patch', `${TM}/entries/${entryIds[0]}`)
        .send({ description: 'Design review (API)' })
        .expect(200);

      const resubmitted = await emp.as('post', `${TM}/timesheets/${W_SHEET}/submit`).expect(200);
      expect(resubmitted.body).toMatchObject({ id: sheetId, status: 'SUBMITTED', rejectionReason: null });
      const approved = await lead.as('post', `${TM}/timesheets/${sheetId}/approve`).expect(200);
      expect(approved.body).toMatchObject({
        status: 'APPROVED',
        decidedBy: { membershipId: lead.membershipId },
      });
      expect((await lead.as('post', `${TM}/timesheets/${sheetId}/approve`).expect(409)).body.code).toBe(
        'INVALID_STATUS',
      );
      expect(await notifications(a, emp, 'timesheet.approved', sheetId)).toHaveLength(1);
      expect(await notifications(a, lead, 'timesheet.submitted', sheetId)).toHaveLength(2); // one per submission

      expect(
        (await outbox(a, 'timesheet.rejected')).some(
          (e) => (e.payload as { reason?: string }).reason === 'Please split the design review by task',
        ),
      ).toBe(true);
      expect(
        (await outbox(a, 'timesheet.approved')).some(
          (e) => (e.payload as { timesheetId: string }).timesheetId === sheetId,
        ),
      ).toBe(true);
      const audits = await db(a, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId: a.tenantId, entityId: sheetId },
          select: { action: true },
        }),
      );
      expect(audits.map((x) => x.action)).toEqual(
        expect.arrayContaining(['timesheet.submitted', 'timesheet.rejected', 'timesheet.approved']),
      );
    });

    it('reopens approved timesheets for approvers only; members may withdraw a submitted week', async () => {
      await emp.as('post', `${TM}/timesheets/${sheetId}/reopen`).expect(403);
      await outsider.as('post', `${TM}/timesheets/${sheetId}/reopen`).expect(403);
      const reopened = await lead.as('post', `${TM}/timesheets/${sheetId}/reopen`).expect(200);
      expect(reopened.body).toMatchObject({ status: 'DRAFT', decidedBy: null, submittedAt: null });
      expect(await notifications(a, emp, 'timesheet.reopened', sheetId)).toHaveLength(1);
      await emp.as('patch', `${TM}/entries/${entryIds[2]}`).send({ durationMinutes: 45 }).expect(200);
      expect((await lead.as('post', `${TM}/timesheets/${sheetId}/reopen`).expect(409)).body.code).toBe(
        'INVALID_STATUS',
      );

      await emp.as('post', `${TM}/timesheets/${W_SHEET}/submit`).expect(200);
      expect((await emp.as('post', `${TM}/timesheets/${sheetId}/reopen`).expect(200)).body.status).toBe(
        'DRAFT',
      );
    });
  });

  describe('reports', () => {
    const range = `from=${W_REPORT}&to=2025-04-13`;

    beforeAll(async () => {
      const repTask = (
        await a
          .as('post', T)
          .send({
            projectId: project.id,
            title: 'Report task',
            assigneeId: rep.membershipId,
            estimateHours: 2,
          })
          .expect(201)
      ).body;
      await log(rep, { date: W_REPORT, startTime: '10:00', endTime: '12:00', taskId: repTask.id });
      await log(rep, { date: '2025-04-08', durationMinutes: 60, projectId: internal.id });
      await log(rep, { date: '2025-04-09', durationMinutes: 30 });
    });

    it('totals minutes, billable amounts and costs by project', async () => {
      const res = await a
        .as('get', `${TM}/reports?${range}&groupBy=project&memberId=${rep.membershipId}`)
        .expect(200);
      const r = res.body;
      expect(r).toMatchObject({
        from: W_REPORT,
        to: '2025-04-13',
        groupBy: 'project',
        scope: 'all',
        amountsVisible: true,
        currency: 'INR',
        warnings: [],
      });
      const byKey = Object.fromEntries(r.rows.map((row: { key: string }) => [row.key, row]));
      expect(byKey[project.id]).toMatchObject({
        label: 'TRK · Tracked Work',
        minutes: 120,
        billableMinutes: 120,
        billableAmount: '4000.00',
        cost: '1600.00',
      });
      expect(byKey[internal.id]).toMatchObject({
        minutes: 60,
        billableMinutes: 0,
        nonBillableMinutes: 60,
        billableAmount: '0.00',
        cost: '800.00',
      });
      expect(byKey.none).toMatchObject({
        label: 'No project',
        minutes: 30,
        billableAmount: '1000.00',
        cost: '400.00',
      });
      expect(r.totals).toEqual({
        minutes: 210,
        billableMinutes: 150,
        nonBillableMinutes: 60,
        billableAmount: '5000.00',
        cost: '2800.00',
      });
      expect(r.daily).toHaveLength(7);
      expect(r.daily[0]).toEqual({ date: W_REPORT, minutes: 120, billableMinutes: 120 });
      expect(r.utilization).toEqual([
        {
          member: expect.objectContaining({ membershipId: rep.membershipId }),
          minutes: 210,
          billableMinutes: 150,
          capacityMinutes: 2400,
          utilizationPercent: 9,
          billablePercent: 71,
        },
      ]);
      expect(r.utilizationNote).toMatch(/not a measure of productivity/);
    });

    it('groups by task (estimate vs actual) and by member', async () => {
      const byTask = await a
        .as('get', `${TM}/reports?${range}&groupBy=task&memberId=${rep.membershipId}`)
        .expect(200);
      expect(byTask.body.rows[0]).toMatchObject({
        minutes: 120,
        estimateHours: '2.00',
        actualHours: '2.00',
        sublabel: 'Tracked Work',
      });
      const byMember = await a.as('get', `${TM}/reports?${range}&groupBy=member`).expect(200);
      expect(byMember.body.rows).toEqual([
        expect.objectContaining({ key: rep.membershipId, minutes: 210, billableAmount: '5000.00' }),
      ]);
    });

    it('limits people without time.view_all to their own time, and hides rates without rate access', async () => {
      const own = await rep.as('get', `${TM}/reports?${range}`).expect(200);
      expect(own.body).toMatchObject({
        scope: 'own',
        amountsVisible: true,
        utilization: null,
        utilizationNote: null,
      });
      expect(own.body.totals).toMatchObject({ minutes: 210, billableAmount: '5000.00' });
      await rep.as('get', `${TM}/reports?${range}&memberId=${a.membershipId}`).expect(403);
      expect((await emp.as('get', `${TM}/reports?${range}`).expect(200)).body.totals.minutes).toBe(0); // emp logged nothing that week

      const managed = await pm.as('get', `${TM}/reports?${range}&memberId=${rep.membershipId}`).expect(200);
      expect(managed.body).toMatchObject({
        amountsVisible: false,
        totals: { minutes: 210, billableAmount: null, cost: null },
      });
      expect(managed.body.utilization).toHaveLength(1);
      await a.as('get', `${TM}/reports?from=2025-01-01&to=2026-06-30`).expect(400);
    });
  });

  describe('permissions & tenant isolation', () => {
    let ownerEntry: string;
    let empEntry: string;

    beforeAll(async () => {
      ownerEntry = (await log(a, { date: W_PERMS, durationMinutes: 30 })).body.id;
      empEntry = (await log(emp, { date: '2025-05-06', durationMinutes: 45, taskId: task.id })).body.id;
    });

    it('employees only see and change their own time', async () => {
      await emp.as('get', `${TM}/entries?all=true`).expect(403);
      await emp.as('get', `${TM}/entries?memberId=${a.membershipId}`).expect(403);
      const mine = await emp.as('get', `${TM}/entries?pageSize=200`).expect(200);
      expect(mine.body.items.length).toBeGreaterThan(0);
      expect(
        mine.body.items.every(
          (e: { member: { membershipId: string } }) => e.member.membershipId === emp.membershipId,
        ),
      ).toBe(true);
      await emp.as('patch', `${TM}/entries/${ownerEntry}`).send({ description: 'Not mine' }).expect(404);
      await emp.as('delete', `${TM}/entries/${ownerEntry}`).expect(404);
      await emp.as('get', `${TM}/timesheets/${W_PERMS}?memberId=${a.membershipId}`).expect(403);
      await emp.as('get', `${TM}/approvals`).expect(403);

      const everyone = await pm.as('get', `${TM}/entries?all=true&from=${W_PERMS}&to=2025-05-11`).expect(200);
      expect(everyone.body.items.map((e: { id: string }) => e.id)).toEqual(
        expect.arrayContaining([ownerEntry, empEntry]),
      );
      expect(everyone.body.items.find((e: { id: string }) => e.id === empEntry).canEdit).toBe(true);

      const fixed = await a
        .as('patch', `${TM}/entries/${empEntry}`)
        .send({ description: 'Corrected by admin' })
        .expect(200);
      expect(fixed.body).toMatchObject({
        description: 'Corrected by admin',
        member: { membershipId: emp.membershipId },
      });
      const audit = await db(a, (tx) =>
        tx.auditLog.findFirst({
          where: { tenantId: a.tenantId, action: 'time_entry.updated', entityId: empEntry },
        }),
      );
      expect(audit).toBeTruthy();
    });

    it('company B cannot read, change or reference company A time', async () => {
      const sheet = await db(a, (tx) =>
        tx.timesheet.findFirstOrThrow({
          where: {
            tenantId: a.tenantId,
            membershipId: emp.membershipId,
            weekStart: new Date(`${W_SHEET}T00:00:00Z`),
          },
        }),
      );
      await b.as('patch', `${TM}/entries/${empEntry}`).send({ description: 'Hijack' }).expect(404);
      await b.as('delete', `${TM}/entries/${empEntry}`).expect(404);
      await b.as('get', `${TM}/timesheets/${W_SHEET}?memberId=${emp.membershipId}`).expect(404);
      await b.as('post', `${TM}/timesheets/${sheet.id}/approve`).expect(404);
      await b
        .as('post', `${TM}/timesheets/${sheet.id}/reject`)
        .send({ reason: 'Cross-tenant probe' })
        .expect(404);
      await b.as('post', `${TM}/timesheets/${sheet.id}/reopen`).expect(404);
      await b
        .as('post', `${TM}/entries`)
        .send({ date: W_PERMS, durationMinutes: 30, taskId: task.id })
        .expect(404);
      await b
        .as('post', `${TM}/entries`)
        .send({ date: W_PERMS, durationMinutes: 30, projectId: project.id })
        .expect(404);
      await b.as('post', `${TM}/timer/start`).send({ taskId: task.id }).expect(404);
      await b.as('get', `${TM}/reports?projectId=${project.id}`).expect(404);
      const theirs = await b.as('get', `${TM}/entries?all=true`).expect(200);
      expect(theirs.body.total).toBe(0);
      expect((await b.as('get', `${TM}/approvals`).expect(200)).body).toEqual([]);
      const report = await b
        .as('get', `${TM}/reports?from=2025-01-01&to=2025-12-31&groupBy=member`)
        .expect(200);
      expect(report.body.totals.minutes).toBe(0);
      const untouched = await db(a, (tx) => tx.timeEntry.findUniqueOrThrow({ where: { id: empEntry } }));
      expect(untouched.description).toBe('Corrected by admin');
      expect((await db(a, (tx) => tx.timesheet.findUniqueOrThrow({ where: { id: sheet.id } }))).status).toBe(
        sheet.status,
      );
    });
  });
});
