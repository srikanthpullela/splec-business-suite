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
    expect((await getEvent()).taskEmailSentAt).not.toBeNull();
    await db.tenant((tx) => tx.outboxEvent.update({ where: { id: failed.id }, data: { status: 'PENDING', availableAt: new Date(0) } }), { tenantId: owner.tenantId });
    await app.get(OutboxDispatcher).drain(100);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not send for non-sprint or unassigned tickets, or after the address is removed', async () => {
    send.mockClear();
    const logs = jest.spyOn(Logger.prototype, 'log');
    await assignee.as('patch', '/api/v1/auth/me').send({ firstName: 'Alex', lastName: 'Employee', secondaryEmail: null }).expect(200);
    expect((await assignee.as('get', '/api/v1/auth/me').expect(200)).body.user.secondaryEmail).toBeNull();
    await owner.as('post', '/api/v1/tasks').send({ projectId, title: 'Ordinary task', assigneeId: assignee.membershipId }).expect(201);
    await owner.as('post', '/api/v1/tasks').send({ projectId, sprintId, title: 'Unassigned' }).expect(201);
    await owner.as('post', '/api/v1/tasks').send({ projectId, sprintId, title: 'No secondary email', assigneeId: assignee.membershipId }).expect(201);
    await app.get(OutboxDispatcher).drain(100);
    expect(send).not.toHaveBeenCalled();
    expect(logs).toHaveBeenCalledWith(expect.stringContaining('task, sprint, or assignee missing'));
    expect(logs).toHaveBeenCalledWith(expect.stringContaining('assignee has no secondary email'));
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
