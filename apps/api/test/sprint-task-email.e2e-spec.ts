import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { OutboxDispatcher } from '../src/core/events/outbox-dispatcher.service';
import { MailService } from '../src/core/mail/mail.service';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

describe('Sprint ticket email (e2e)', () => {
  let app: NestExpressApplication;
  let owner: TestCompany;
  let assignee: TestCompany;
  let projectId: string;
  let sprintId: string;
  let send: jest.SpyInstance;
  const drain = () => app.get(OutboxDispatcher).drain(100);

  beforeAll(async () => {
    app = await createTestApp();
    owner = await registerCompany(app);
    const email = `employee+${randomUUID()}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    await app.get(Db).tenant(async (tx) => {
      const user = await tx.user.create({ data: { email, passwordHash, firstName: 'Alex', lastName: 'Employee' } });
      const role = await tx.role.findFirstOrThrow({ where: { tenantId: owner.tenantId, key: 'employee' } });
      await tx.membership.create({ data: { tenantId: owner.tenantId, userId: user.id, roleId: role.id } });
    }, { tenantId: owner.tenantId });
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    assignee = await companyFromToken(app, login.body.accessToken, email, PASSWORD);
    projectId = (await owner.as('post', '/api/v1/projects').send({ name: 'Email Project', code: 'EML' }).expect(201)).body.id;
    sprintId = (await owner.as('post', '/api/v1/sprints').send({
      projectId, name: 'Sprint Alpha', goal: 'Ship safely', startDate: '2030-01-01', endDate: '2030-01-14',
    }).expect(201)).body.id;
    send = jest.spyOn(app.get(MailService), 'sendRequired').mockResolvedValue(undefined);
  });

  afterAll(async () => app.close());

  it('lets each user set, validate, and remove their own secondary address', async () => {
    const profile = { firstName: 'Alex', lastName: 'Employee' };
    await assignee.as('patch', '/api/v1/auth/me').send({ ...profile, secondaryEmail: 'not-an-email' }).expect(400);
    await assignee.as('patch', '/api/v1/auth/me').send({ ...profile, secondaryEmail: 'alex.personal@example.com' }).expect(200);
    expect((await assignee.as('get', '/api/v1/auth/me').expect(200)).body.user.secondaryEmail).toBe('alex.personal@example.com');
    expect((await owner.as('get', '/api/v1/auth/me').expect(200)).body.user.secondaryEmail).toBeNull();
  });

  it('creates a sprint ticket atomically and sends its details to the assignee, with retries and deduplication', async () => {
    const created = await owner.as('post', '/api/v1/tasks').send({
      projectId, sprintId, title: 'Build checkout', description: 'Implement checkout', priority: 'HIGH',
      assigneeId: assignee.membershipId, dueDate: '2030-01-10', estimateHours: '3',
    }).expect(201);
    const detail = await owner.as('get', `/api/v1/sprints/${sprintId}`).expect(200);
    expect(detail.body.columns.flatMap((c: { tasks: { id: string }[] }) => c.tasks).map((t: { id: string }) => t.id)).toContain(created.body.id);

    send.mockRejectedValueOnce(new Error('SMTP unavailable'));
    await app.get(OutboxDispatcher).drain(100);
    const db = app.get(Db);
    const getEvent = () => db.tenant((tx) => tx.outboxEvent.findFirstOrThrow({
      where: { tenantId: owner.tenantId, type: 'task.created', payload: { path: ['taskId'], equals: created.body.id } },
    }), { tenantId: owner.tenantId });
    const failed = await getEvent();
    expect(failed.status).toBe('PENDING');
    expect(failed.lastError).toContain('SMTP unavailable');
    await db.tenant((tx) => tx.outboxEvent.update({ where: { id: failed.id }, data: { availableAt: new Date(0) } }), { tenantId: owner.tenantId });
    await app.get(OutboxDispatcher).drain(100);
    expect(send).toHaveBeenCalledTimes(2);
    const message = send.mock.calls[1]![0];
    expect(message.to).toBe('alex.personal@example.com');
    expect(message.subject).toContain(created.body.key);
    for (const text of ['Build checkout', 'Implement checkout', 'Email Project', 'Sprint Alpha', '2030-01-01', '2030-01-14', 'Ship safely', '2030-01-10']) {
      expect(message.text).toContain(text);
    }
    expect(message.action.url).toContain(`/tasks?task=${created.body.id}`);
    expect(message.subject).toBe(`New sprint ticket: ${created.body.key} — Build checkout`);
    expect(message.text).toContain('Duration: 14 days');
    expect((await getEvent()).taskEmailSentAt).not.toBeNull();
    await db.tenant((tx) => tx.outboxEvent.update({ where: { id: failed.id }, data: { status: 'PENDING', availableAt: new Date(0) } }), { tenantId: owner.tenantId });
    await app.get(OutboxDispatcher).drain(100);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('emails the assignee once per update, describing what changed, and nothing for a save that changes nothing', async () => {
    const created = await owner.as('post', '/api/v1/tasks').send({
      projectId, sprintId, title: 'Updatable', priority: 'LOW', assigneeId: assignee.membershipId,
    }).expect(201);
    await drain();
    send.mockClear();

    await owner.as('patch', `/api/v1/tasks/${created.body.id}`).send({
      priority: 'HIGHEST', dueDate: '2030-01-12', status: 'IN_PROGRESS', description: 'Rewritten',
    }).expect(200);
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    const edited = send.mock.calls[0]![0];
    expect(edited.to).toBe('alex.personal@example.com');
    expect(edited.subject).toBe(`Ticket updated: ${created.body.key} — Updatable`);
    for (const line of ['• Status: To do → In progress', '• Priority: Low → Highest', '• Due date: Not set → 2030-01-12', '• Description: updated']) {
      expect(edited.text).toContain(line);
    }
    expect(edited.text).toContain('A ticket assigned to you has been updated.');
    expect(edited.text).toContain('Sprint: Sprint Alpha');
    expect(edited.action.url).toContain(`/tasks?task=${created.body.id}`);

    send.mockClear();
    await owner.as('patch', `/api/v1/tasks/${created.body.id}`).send({ priority: 'HIGHEST', status: 'IN_PROGRESS' }).expect(200);
    await owner.as('post', `/api/v1/tasks/${created.body.id}/move`).send({ status: 'IN_PROGRESS' }).expect(200);
    await drain();
    expect(send).not.toHaveBeenCalled();

    await owner.as('post', `/api/v1/tasks/${created.body.id}/move`).send({ status: 'CODE_REVIEW' }).expect(200);
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].text).toContain('• Status: In progress → Code review');
  });

  it('emails any ticket, to its assignee or else its reporter, and nothing without a saved address', async () => {
    send.mockClear();
    const logs = jest.spyOn(Logger.prototype, 'log');

    const plain = await owner.as('post', '/api/v1/tasks').send({ projectId, title: 'Ordinary task', assigneeId: assignee.membershipId }).expect(201);
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ to: 'alex.personal@example.com', subject: `New ticket: ${plain.body.key} — Ordinary task` });
    expect(send.mock.calls[0]![0].text).not.toContain('Sprint:');

    // Nobody is assigned, so the reporter is the recipient, but the owner has not saved an address yet.
    send.mockClear();
    await owner.as('post', '/api/v1/tasks').send({ projectId, sprintId, title: 'Unassigned, no address' }).expect(201);
    await drain();
    expect(send).not.toHaveBeenCalled();
    expect(logs).toHaveBeenCalledWith(expect.stringContaining('recipient has no secondary email'));

    const me = (await owner.as('get', '/api/v1/auth/me').expect(200)).body.user;
    await owner.as('patch', '/api/v1/auth/me').send({ firstName: me.firstName, lastName: me.lastName, secondaryEmail: 'owner.personal@example.com' }).expect(200);
    const unassigned = await owner.as('post', '/api/v1/tasks').send({ projectId, sprintId, title: 'Unassigned ticket' }).expect(201);
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    const reporterMail = send.mock.calls[0]![0];
    expect(reporterMail).toMatchObject({ to: 'owner.personal@example.com', subject: `New sprint ticket: ${unassigned.body.key} — Unassigned ticket` });
    expect(reporterMail.text).toContain('It is not assigned to anyone yet.');
    expect(reporterMail.text).toContain('Assignee: Unassigned');

    // A ticket assigned before its creation email went out is mailed once, to the new assignee, not to its reporter as well.
    send.mockClear();
    const reassigned = await owner.as('post', '/api/v1/tasks').send({ projectId, title: 'Created, then assigned' }).expect(201);
    await owner.as('patch', `/api/v1/tasks/${reassigned.body.id}`).send({ assigneeId: assignee.membershipId }).expect(200);
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ to: 'alex.personal@example.com', subject: `Ticket updated: ${reassigned.body.key} — Created, then assigned` });
    expect(send.mock.calls[0]![0].text).toContain('• Assignee: Not set → Alex Employee');

    send.mockClear();
    await assignee.as('patch', '/api/v1/auth/me').send({ firstName: 'Alex', lastName: 'Employee', secondaryEmail: null }).expect(200);
    expect((await assignee.as('get', '/api/v1/auth/me').expect(200)).body.user.secondaryEmail).toBeNull();
    await owner.as('post', '/api/v1/tasks').send({ projectId, title: 'After removal', assigneeId: assignee.membershipId }).expect(201);
    await drain();
    expect(send).not.toHaveBeenCalled();
    logs.mockRestore();
  });

  it('rejects unauthorized and cross-project sprint creation', async () => {
    await assignee.as('post', '/api/v1/tasks').send({ projectId, sprintId, title: 'No sprint permission' }).expect(403);
    const otherProject = (await owner.as('post', '/api/v1/projects').send({ name: 'Other', code: 'OTH' }).expect(201)).body.id;
    await owner.as('post', '/api/v1/tasks').send({ projectId: otherProject, sprintId, title: 'Wrong project' }).expect(400);
    await owner.as('post', '/api/v1/tasks').send({ projectId, sprintId, status: 'DONE', title: 'Already done' }).expect(409);
  });

  it('sends a test message to the saved address and explains why delivery failed', async () => {
    send.mockClear();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const test = () => assignee.as('post', '/api/v1/auth/secondary-email/test');
    expect((await test().expect(400)).body.code).toBe('NO_SECONDARY_EMAIL');

    await assignee.as('patch', '/api/v1/auth/me').send({ firstName: 'Alex', lastName: 'Employee', secondaryEmail: 'alex.personal@example.com' }).expect(200);
    expect((await test().expect(424)).body.code).toBe('EMAIL_NOT_CONFIGURED');

    const enabled = jest.spyOn(app.get(MailService), 'enabled', 'get').mockReturnValue(true);
    expect((await test().expect(200)).body).toEqual({ sentTo: 'alex.personal@example.com' });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'alex.personal@example.com' }));

    send.mockRejectedValueOnce(Object.assign(new Error('Invalid login: 535 5.7.8 Authentication failed'), { code: 'EAUTH', response: '535 5.7.8 Authentication failed' }));
    const failed = (await test().expect(424)).body;
    expect(failed.code).toBe('EMAIL_DELIVERY_FAILED');
    expect(failed.message).toContain('rejected the SMTP login');
    expect(failed.message).toContain('535 5.7.8 Authentication failed');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EAUTH'));
    enabled.mockRestore();
    warn.mockRestore();
  });
});
