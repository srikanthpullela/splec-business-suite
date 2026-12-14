import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/core/db/db.service';
import { OutboxDispatcher } from '../src/core/events/outbox-dispatcher.service';
import { MailService } from '../src/core/mail/mail.service';
import { DirectorEmail, latestDigestDue } from '../src/modules/insights/director-email.service';
import { createTestApp, registerCompany, type TestCompany } from './helpers';

describe('Director email (e2e)', () => {
  let app: NestExpressApplication;
  let owner: TestCompany;
  let other: TestCompany;
  let db: Db;
  let send: jest.SpyInstance;
  let enabled: jest.SpyInstance;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(Db);
    owner = await registerCompany(app);
    other = await registerCompany(app);
    await app.get(OutboxDispatcher).drain(100);
    send = jest.spyOn(app.get(MailService), 'sendRequired').mockResolvedValue(undefined);
    enabled = jest.spyOn(app.get(MailService), 'enabled', 'get').mockReturnValue(true);
  });

  afterAll(async () => {
    enabled.mockRestore();
    send.mockRestore();
    await app.close();
  });

  it('sends an expense alert only to the same company, and does not resend a processed event', async () => {
    send.mockClear();
    const expense = await owner.as('post', '/api/v1/expenses').send({
      category: 'TRAVEL', description: 'Director test travel', amount: 125, expenseDate: '2026-12-01',
    }).expect(201);
    const event = await db.tenant((tx) => tx.outboxEvent.findFirstOrThrow({
      where: { type: 'expense.created', payload: { path: ['expenseId'], equals: expense.body.id } },
    }), { tenantId: owner.tenantId });
    await app.get(OutboxDispatcher).drain(100);
    const alerts = send.mock.calls.map(([message]) => message).filter((message) => message.subject === 'Elqyra update: Expense created');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ to: owner.email, action: { url: 'http://localhost:5173/finance/expenses' } });
    expect(alerts[0].text).toContain('Director test travel');
    expect(alerts[0].text).toContain('125');
    expect(alerts[0].to).not.toBe(other.email);
    await db.tenant((tx) => tx.outboxEvent.update({ where: { id: event.id }, data: { status: 'PENDING', availableAt: new Date(0) } }), { tenantId: owner.tenantId });
    await app.get(OutboxDispatcher).drain(100);
    expect(send.mock.calls.map(([message]) => message).filter((message) => message.subject === 'Elqyra update: Expense created')).toHaveLength(1);
  });

  it('uses the secondary address, respects admin permissions, and retries failed sends', async () => {
    send.mockClear();
    const adminEmail = `director-${randomUUID()}@example.com`;
    await db.tenant(async (tx) => {
      const user = await tx.user.create({ data: { email: adminEmail, passwordHash: 'unused', firstName: 'Restricted', lastName: 'Admin' } });
      const role = await tx.role.findFirstOrThrow({ where: { tenantId: owner.tenantId, key: 'admin' } });
      await tx.role.update({ where: { id: role.id }, data: { permissions: ['company.view'] } });
      await tx.membership.create({ data: { tenantId: owner.tenantId, userId: user.id, roleId: role.id } });
      await tx.user.update({ where: { email: owner.email }, data: { secondaryEmail: 'director-secondary@example.com' } });
    }, { tenantId: owner.tenantId });
    const event = { id: randomUUID(), tenantId: owner.tenantId, type: 'expense.created' as const, occurredAt: new Date().toISOString(), data: { amount: '45', currency: 'INR' } };
    send.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(app.get(DirectorEmail).handle(event)).rejects.toThrow('SMTP down');
    await app.get(DirectorEmail).handle(event);
    await app.get(DirectorEmail).handle(event);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.every(([message]) => message.to === 'director-secondary@example.com')).toBe(true);
  });

  it('requires opt-in and sends one weekly summary with deadlines, stale tasks and links', async () => {
    send.mockClear();
    const service = app.get(DirectorEmail);
    const now = new Date();
    const due = latestDigestDue(now);
    const project = await owner.as('post', '/api/v1/projects').send({ name: 'Digest project', code: 'DGST' }).expect(201);
    const task = await owner.as('post', '/api/v1/tasks').send({ projectId: project.body.id, title: 'Overdue example', dueDate: '2020-01-01' }).expect(201);
    await db.tenant(async (tx) => {
      await tx.task.update({ where: { id: task.body.id }, data: { createdAt: new Date(now.getTime() - 10 * 86_400_000) } });
    }, { tenantId: owner.tenantId });
    await service.sendWeekly(now);
    expect(send.mock.calls.some(([message]) => message.subject.startsWith('Elqyra weekly overview:') && message.to === 'director-secondary@example.com')).toBe(false);
    await owner.as('patch', '/api/v1/company/profile').send({ weeklyDirectorEmailEnabled: true }).expect(200);
    await db.tenant((tx) => tx.companyProfile.update({ where: { tenantId: owner.tenantId }, data: { weeklyDirectorEmailEnabledAt: new Date(due.getTime() - 1) } }), { tenantId: owner.tenantId });
    await service.sendWeekly(now);
    await service.sendWeekly(now);
    const digests = send.mock.calls.map(([message]) => message).filter((message) => message.subject.startsWith('Elqyra weekly overview:') && message.to === 'director-secondary@example.com');
    expect(digests).toHaveLength(1);
    expect(digests[0].text).toContain('Overdue example');
    expect(digests[0].text).toContain('No status movement for 7 days');
    expect(digests[0].text.split('No status movement for 7 days')[1]).toContain('Overdue example');
    expect(digests[0].text).toContain(`/tasks?task=${task.body.id}`);
    expect(digests[0].action.url).toBe('http://localhost:5173/dashboard');
    await owner.as('patch', '/api/v1/company/profile').send({ weeklyDirectorEmailEnabled: false }).expect(200);
    expect((await owner.as('get', '/api/v1/company/profile').expect(200)).body.weeklyDirectorEmailEnabled).toBe(false);
    await service.sendWeekly(new Date(now.getTime() + 7 * 86_400_000));
    expect(send.mock.calls.map(([message]) => message).filter((message) => message.subject.startsWith('Elqyra weekly overview:') && message.to === 'director-secondary@example.com')).toHaveLength(1);
  });
});
