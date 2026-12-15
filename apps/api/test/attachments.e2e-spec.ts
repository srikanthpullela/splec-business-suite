import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { ATTACHMENT_MAX_BYTES } from '@splec/shared';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { PrismaService } from '../src/core/db/prisma.service';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

/** A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

const binary = (res: unknown, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  const stream = res as NodeJS.ReadableStream;
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
};

describe('Attachments (e2e)', () => {
  let app: NestExpressApplication;
  let db: Db;
  let owner: TestCompany;
  let other: TestCompany;
  let employee: TestCompany;
  let finance: TestCompany;
  /** Sees every ticket and may comment, but not edit tickets. */
  let commenter: TestCompany;
  let projectId: string;
  let ticketId: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(Db);
    [owner, other] = await Promise.all([registerCompany(app), registerCompany(app)]);
    const role = await owner.as('post', '/api/v1/roles').send({ name: 'Commenter', permissions: ['projects.view_all', 'tasks.view_all', 'tasks.comment'] }).expect(201);
    [employee, finance, commenter] = await Promise.all([memberWithRole(owner, 'employee'), memberWithRole(owner, 'finance_manager'), memberWithRole(owner, role.body.key)]);
    projectId = (await owner.as('post', '/api/v1/projects').send({ name: 'Checkout', code: 'ATT' }).expect(201)).body.id;
    ticketId = (await owner.as('post', '/api/v1/tasks').send({ projectId, title: 'Checkout breaks on Safari', type: 'BUG', assigneeId: employee.membershipId }).expect(201)).body.id;
  });

  afterAll(async () => app.close());

  async function memberWithRole(company: TestCompany, roleKey: string): Promise<TestCompany> {
    const email = `${roleKey}+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    const user = await app.get(PrismaService).user.create({ data: { email, passwordHash, firstName: 'Team', lastName: roleKey, emailVerifiedAt: new Date() } });
    await db.tenant(
      async (tx) => {
        const r = await tx.role.findFirstOrThrow({ where: { tenantId: company.tenantId, key: roleKey } });
        await tx.membership.create({ data: { tenantId: company.tenantId, userId: user.id, roleId: r.id } });
      },
      { tenantId: company.tenantId, userId: user.id },
    );
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  const upload = (who: TestCompany, file: Buffer, name: string, query = '') =>
    who.as('post', `/api/v1/attachments${query}`).attach('file', file, { filename: name, contentType: name.endsWith('.pdf') ? 'application/pdf' : 'image/png' });

  it('attaches screenshots to a ticket, shows them to whoever can see it, and notes it in the history', async () => {
    const res = await upload(employee, PNG, 'checkout.png', `?taskId=${ticketId}`).expect(201);
    expect(res.body).toMatchObject({ fileName: 'checkout.png', contentType: 'image/png', size: PNG.length, canDelete: true, uploadedBy: { membershipId: employee.membershipId } });
    expect(res.body.url).toBe(`/api/v1/attachments/${res.body.id}`);

    const ticket = await owner.as('get', `/api/v1/tasks/${ticketId}`).expect(200);
    expect(ticket.body.attachments).toEqual([expect.objectContaining({ id: res.body.id, canDelete: true })]);
    const served = await owner.as('get', res.body.url).buffer(true).parse(binary).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0);
    const history = await owner.as('get', `/api/v1/tasks/${ticketId}/activity`).expect(200);
    expect(history.body).toContainEqual(expect.objectContaining({ type: 'ATTACHMENT_ADDED', data: expect.objectContaining({ fileName: 'checkout.png' }) }));

    // People who can't see the ticket can't see its files, or add to it.
    const hidden = (await owner.as('post', '/api/v1/tasks').send({ projectId, title: 'Not for the employee' }).expect(201)).body.id;
    await upload(employee, PNG, 'nope.png', `?taskId=${hidden}`).expect(404);
    await finance.as('get', res.body.url).expect(404);
    await other.as('get', res.body.url).expect(404);
  });

  it('accepts images and PDFs by their bytes, keeps file names, and caps the size', async () => {
    const pdf = await upload(employee, PDF, 'Rapport café.pdf', `?taskId=${ticketId}`).expect(201);
    expect(pdf.body).toMatchObject({ contentType: 'application/pdf', fileName: 'Rapport café.pdf' });
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    expect((await upload(employee, html, 'cat.png', `?taskId=${ticketId}`).expect(400)).body.code).toBe('UNSUPPORTED_FILE');
    await upload(employee, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'logo.png', `?taskId=${ticketId}`).expect(400);
    await upload(employee, Buffer.alloc(ATTACHMENT_MAX_BYTES + 1), 'huge.png', `?taskId=${ticketId}`).expect(413);
    expect((await employee.as('post', '/api/v1/attachments').expect(400)).body.code).toBe('FILE_REQUIRED');
    await employee.as('post', `/api/v1/attachments?taskId=${ticketId}&expenseId=${randomUUID()}`).attach('file', PNG, 'a.png').expect(400);
  });

  it('links screenshots added while writing a new ticket, and only the writer’s own', async () => {
    const mine = (await upload(employee, PNG, 'draft.png').expect(201)).body;
    const theirs = (await upload(owner, PNG, 'owner.png').expect(201)).body;
    await employee.as('get', mine.url).expect(200);
    await owner.as('get', mine.url).expect(404);

    const titled = 'Ticket with a screenshot';
    const refused = await employee.as('post', '/api/v1/tasks').send({ projectId, title: titled, assigneeId: employee.membershipId, attachmentIds: [mine.id, theirs.id] }).expect(400);
    expect(refused.body.code).toBe('INVALID_ATTACHMENT');
    const list = await owner.as('get', `/api/v1/tasks?projectId=${projectId}&q=${encodeURIComponent(titled)}`).expect(200);
    expect(list.body.total).toBe(0);

    const created = await employee.as('post', '/api/v1/tasks').send({ projectId, title: titled, assigneeId: employee.membershipId, attachmentIds: [mine.id] }).expect(201);
    expect(created.body.attachments).toEqual([expect.objectContaining({ id: mine.id, fileName: 'draft.png' })]);
    await owner.as('get', mine.url).expect(200);
  });

  it('lets uploaders and ticket editors remove files; deleting the ticket removes them', async () => {
    const byCommenter = (await upload(commenter, PNG, 'mine.png', `?taskId=${ticketId}`).expect(201)).body;
    const byOwner = (await upload(owner, PNG, 'owners.png', `?taskId=${ticketId}`).expect(201)).body;
    expect((await commenter.as('delete', `/api/v1/attachments/${byOwner.id}`).expect(403)).body.code).toBe('ATTACHMENT_DELETE_FORBIDDEN');
    await commenter.as('delete', `/api/v1/attachments/${byCommenter.id}`).expect(204);
    await employee.as('delete', `/api/v1/attachments/${byOwner.id}`).expect(204);
    const history = await owner.as('get', `/api/v1/tasks/${ticketId}/activity`).expect(200);
    expect(history.body).toContainEqual(expect.objectContaining({ type: 'ATTACHMENT_REMOVED', data: expect.objectContaining({ fileName: 'owners.png' }) }));

    const doomed = (await owner.as('post', '/api/v1/tasks').send({ projectId, title: 'To be deleted' }).expect(201)).body.id;
    const file = (await upload(owner, PNG, 'gone.png', `?taskId=${doomed}`).expect(201)).body;
    await owner.as('delete', `/api/v1/tasks/${doomed}`).expect(204);
    await owner.as('get', file.url).expect(404);
  });

  it('keeps receipts on expenses: added by the expense team, locked once approved', async () => {
    const receipt = (await upload(finance, PDF, 'aws-invoice.pdf').expect(201)).body;
    const expense = await finance
      .as('post', '/api/v1/expenses')
      .send({ category: 'SOFTWARE_SUBSCRIPTIONS', description: 'AWS December', amount: 4200, expenseDate: '2026-12-01', attachmentIds: [receipt.id] })
      .expect(201);
    expect(expense.body.attachments).toEqual([expect.objectContaining({ id: receipt.id, fileName: 'aws-invoice.pdf', contentType: 'application/pdf', canDelete: true })]);
    const second = (await upload(finance, PNG, 'payment.png', `?expenseId=${expense.body.id}`).expect(201)).body;
    const list = await finance.as('get', '/api/v1/expenses?q=AWS%20December').expect(200);
    expect(list.body.items[0].attachments.map((a: { id: string }) => a.id)).toEqual([receipt.id, second.id]);
    await employee.as('get', receipt.url).expect(404);
    await upload(employee, PNG, 'x.png', `?expenseId=${expense.body.id}`).expect(404);

    // Submitters may add receipts to their own expenses only.
    const role = await owner.as('post', '/api/v1/roles').send({ name: 'Expense submitter', permissions: ['expenses.view', 'expenses.create'] }).expect(201);
    const submitter = await memberWithRole(owner, role.body.key);
    await upload(submitter, PNG, 'x.png', `?expenseId=${expense.body.id}`).expect(403);
    const own = await submitter.as('post', '/api/v1/expenses').send({ category: 'TRAVEL', description: 'Taxi to client', amount: 600, expenseDate: '2026-12-02' }).expect(201);
    await upload(submitter, PNG, 'taxi.png', `?expenseId=${own.body.id}`).expect(201);

    await owner.as('post', `/api/v1/expenses/${expense.body.id}/approve`).expect(200);
    const approved = await finance.as('get', `/api/v1/expenses/${expense.body.id}`).expect(200);
    expect(approved.body.attachments.every((a: { canDelete: boolean }) => !a.canDelete)).toBe(true);
    expect((await finance.as('delete', `/api/v1/attachments/${second.id}`).expect(409)).body.code).toBe('EXPENSE_LOCKED');
    await owner.as('delete', `/api/v1/attachments/${second.id}`).expect(204);

    await owner.as('delete', `/api/v1/expenses/${expense.body.id}`).expect(204);
    await owner.as('get', receipt.url).expect(404);
  });

  it('counts files toward the company’s storage and refuses uploads beyond it', async () => {
    const usage = await owner.as('get', '/api/v1/subscription').expect(200);
    expect(usage.body.usage.storage).toMatchObject({ limit: 500 * 1024 * 1024 });
    expect(usage.body.usage.storage.used).toBeGreaterThan(0);

    // A stand-in for a full company: one record claiming almost the whole 500 MB.
    const filler = await db.tenant(
      (tx) => tx.attachment.create({ data: { tenantId: owner.tenantId, fileName: 'filler.pdf', contentType: 'application/pdf', size: 500 * 1024 * 1024 - 10, data: new Uint8Array([1]) }, select: { id: true } }),
      { tenantId: owner.tenantId },
    );
    try {
      expect((await upload(owner, PNG, 'one-more.png', `?taskId=${ticketId}`).expect(413)).body.code).toBe('STORAGE_FULL');
      expect((await owner.as('post', '/api/v1/idea-images').attach('file', PNG, 'idea.png').expect(413)).body.code).toBe('STORAGE_FULL');
      await upload(other, PNG, 'their-company.png').expect(201);
    } finally {
      await db.tenant((tx) => tx.attachment.delete({ where: { id: filler.id } }), { tenantId: owner.tenantId });
    }
    await upload(owner, PNG, 'fits-again.png', `?taskId=${ticketId}`).expect(201);
  });
});
