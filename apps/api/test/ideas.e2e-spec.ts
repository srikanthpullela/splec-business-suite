import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { IDEA_IMAGE_MAX_BYTES } from '@splec/shared';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { PrismaService } from '../src/core/db/prisma.service';
import { OutboxDispatcher } from '../src/core/events/outbox-dispatcher.service';
import { MailService } from '../src/core/mail/mail.service';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

/** A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

interface Note {
  type: string;
  title: string;
  link: string;
}

const binary = (res: unknown, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  const stream = res as NodeJS.ReadableStream;
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
};

describe('Ideas (e2e)', () => {
  let app: NestExpressApplication;
  let db: Db;
  let owner: TestCompany;
  let other: TestCompany;
  let admin: TestCompany;
  let employee: TestCompany;
  /** A custom role with ideas.view + ideas.contribute but not ideas.manage. */
  let contributor: TestCompany;
  let group: { id: string };
  let idea: { id: string; body: string; updatedAt: string; lastActivityAt: string };
  let thread: { id: string };
  let general: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(Db);
    [owner, other] = await Promise.all([registerCompany(app), registerCompany(app)]);
    const role = await owner.as('post', '/api/v1/roles').send({ name: 'Idea contributor', permissions: ['ideas.view', 'ideas.contribute'] }).expect(201);
    [admin, employee, contributor] = await Promise.all([memberWithRole(owner, 'admin'), memberWithRole(owner, 'employee'), memberWithRole(owner, role.body.key)]);
    await app.get(OutboxDispatcher).drain();
  });

  afterAll(async () => app.close());

  /** Creates a user + membership with a role directly in the DB and signs them in. */
  async function memberWithRole(company: TestCompany, roleKey: string): Promise<TestCompany> {
    const email = `${roleKey}+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    const user = await app.get(PrismaService).user.create({
      data: { email, passwordHash, firstName: 'Team', lastName: roleKey, emailVerifiedAt: new Date() },
    });
    await db.tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: company.tenantId, key: roleKey } });
        await tx.membership.create({ data: { tenantId: company.tenantId, userId: user.id, roleId: role.id } });
      },
      { tenantId: company.tenantId, userId: user.id },
    );
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  const notifications = async (who: TestCompany): Promise<Note[]> => (await who.as('get', '/api/v1/notifications?pageSize=100').expect(200)).body.items;

  it('organises ideas in groups with names unique per company', async () => {
    const created = await owner.as('post', '/api/v1/idea-groups').send({ name: 'Growth', color: '#2FA897' }).expect(201);
    expect(created.body).toMatchObject({ name: 'Growth', color: '#2fa897', ideaCount: 0, canEdit: true, createdBy: { membershipId: owner.membershipId } });
    group = created.body;
    expect((await admin.as('post', '/api/v1/idea-groups').send({ name: 'growth' }).expect(409)).body.code).toBe('IDEA_GROUP_EXISTS');
    await other.as('post', '/api/v1/idea-groups').send({ name: 'Growth' }).expect(201);

    // The creator or an idea manager may change a group.
    expect((await contributor.as('patch', `/api/v1/idea-groups/${group.id}`).send({ name: 'Mine now' }).expect(403)).body.code).toBe('IDEA_GROUP_FORBIDDEN');
    await admin.as('patch', `/api/v1/idea-groups/${group.id}`).send({ description: 'New offices and markets' }).expect(200);
    const seen = await contributor.as('get', '/api/v1/idea-groups').expect(200);
    expect(seen.body.groups.find((g: { id: string }) => g.id === group.id)).toMatchObject({ description: 'New offices and markets', canEdit: false });
  });

  it('shares ideas written in markdown, and lists, filters and searches them', async () => {
    const body = '## Why\nWe already have **three** clients in Pune.\n\n- Lower rent\n- A bigger hiring pool';
    const res = await owner.as('post', '/api/v1/ideas').send({ title: 'Open a Pune office', body, groupId: group.id }).expect(201);
    expect(res.body).toMatchObject({
      title: 'Open a Pune office',
      body,
      excerpt: 'We already have three clients in Pune. Lower rent A bigger hiring pool',
      group: { id: group.id, name: 'Growth', color: '#2fa897' },
      author: { membershipId: owner.membershipId, name: 'Test Owner' },
      commentCount: 0,
      openThreadCount: 0,
      canEdit: true,
      canDelete: true,
    });
    idea = res.body;
    await contributor.as('post', '/api/v1/ideas').send({ title: 'Four-day week trial', body: 'Fridays off for a quarter.' }).expect(201);

    const all = await admin.as('get', '/api/v1/ideas').expect(200);
    expect(all.body.items.map((i: { title: string }) => i.title)).toEqual(['Four-day week trial', 'Open a Pune office']);
    expect(all.body.items[0]).not.toHaveProperty('body');
    const titles = async (query: string) => (await admin.as('get', `/api/v1/ideas?${query}`).expect(200)).body.items.map((i: { title: string }) => i.title);
    expect(await titles('q=HIRING')).toEqual(['Open a Pune office']);
    expect(await titles(`groupId=${group.id}`)).toEqual(['Open a Pune office']);
    expect(await titles('groupId=none')).toEqual(['Four-day week trial']);
    expect(await titles('sort=title')).toEqual(['Four-day week trial', 'Open a Pune office']);

    const groups = await admin.as('get', '/api/v1/idea-groups').expect(200);
    expect(groups.body).toMatchObject({ totalIdeas: 2, ungroupedIdeas: 1 });
    expect(groups.body.groups.find((g: { id: string }) => g.id === group.id).ideaCount).toBe(1);

    await owner.as('post', '/api/v1/ideas').send({ title: '   ' }).expect(400);
    const foreignGroup = (await other.as('get', '/api/v1/idea-groups').expect(200)).body.groups[0].id;
    expect((await owner.as('post', '/api/v1/ideas').send({ title: 'Elsewhere', groupId: foreignGroup }).expect(400)).body.code).toBe('INVALID_GROUP');
  });

  it('tells the other directors about a new idea, in the app and by email', async () => {
    const mail = app.get(MailService);
    const enabled = jest.spyOn(mail, 'enabled', 'get').mockReturnValue(true);
    const send = jest.spyOn(mail, 'sendRequired').mockResolvedValue(undefined);
    try {
      await app.get(OutboxDispatcher).drain();
      const emails = send.mock.calls.map(([m]) => m).filter((m) => m.subject === 'Elqyra update: Idea created' && m.action?.url.endsWith(`/ideas/${idea.id}`));
      expect(emails.map((m) => m.to).sort()).toEqual([admin.email, owner.email].sort());
      expect(emails[0]!.text).toContain('Open a Pune office');
    } finally {
      send.mockRestore();
      enabled.mockRestore();
    }

    expect(await notifications(admin)).toContainEqual(
      expect.objectContaining({ type: 'idea.created', title: 'Test Owner shared a new idea: Open a Pune office', link: `/ideas/${idea.id}` }),
    );
    expect((await notifications(owner)).some((n) => n.link === `/ideas/${idea.id}`)).toBe(false);
    expect((await notifications(employee)).some((n) => n.type.startsWith('idea.'))).toBe(false);
  });

  it('discusses an idea and threads questions on passages of its text, like Word comments', async () => {
    const url = `/api/v1/ideas/${idea.id}/comments`;
    general = (await admin.as('post', url).send({ body: 'Who would run it?' }).expect(201)).body;
    expect(general).toMatchObject({ parentId: null, anchor: null, isMine: true, canDelete: true, author: { membershipId: admin.membershipId } });

    const anchor = { quote: 'three', prefix: 'Why\nWe already have ', suffix: ' clients in Pune.', start: 20 };
    const started = await admin.as('post', url).send({ body: 'Which clients?', anchor }).expect(201);
    expect(started.body).toMatchObject({ anchor, resolvedAt: null });
    thread = started.body;
    const reply = await owner.as('post', url).send({ body: 'Acme, Globex and Initech.', parentId: thread.id }).expect(201);
    expect(reply.body.parentId).toBe(thread.id);
    // A reply to a reply joins the thread.
    expect((await contributor.as('post', url).send({ body: 'Initech is moving to Mumbai.', parentId: reply.body.id }).expect(201)).body.parentId).toBe(thread.id);
    await owner.as('post', url).send({ body: 'Both?', parentId: thread.id, anchor: { quote: 'Pune' } }).expect(400);
    await owner.as('post', url).send({ body: 'Blank', anchor: { quote: '   ' } }).expect(400);

    // Only threads on the text resolve; replying reopens a resolved thread.
    const resolved = await owner.as('post', `/api/v1/idea-comments/${thread.id}/resolve`).expect(200);
    expect(resolved.body).toMatchObject({ resolvedAt: expect.any(String), resolvedBy: { membershipId: owner.membershipId } });
    expect((await owner.as('get', `/api/v1/ideas/${idea.id}`).expect(200)).body.openThreadCount).toBe(0);
    expect((await owner.as('post', `/api/v1/idea-comments/${general.id}/resolve`).expect(400)).body.code).toBe('NOT_A_THREAD');
    await admin.as('post', url).send({ body: 'What about Mumbai, then?', parentId: thread.id }).expect(201);
    const comments = (await owner.as('get', url).expect(200)).body as { id: string; resolvedAt: string | null }[];
    expect(comments).toHaveLength(5);
    expect(comments.find((c) => c.id === thread.id)!.resolvedAt).toBeNull();
    await owner.as('post', `/api/v1/idea-comments/${thread.id}/resolve`).expect(200);
    expect((await owner.as('post', `/api/v1/idea-comments/${thread.id}/reopen`).expect(200)).body).toMatchObject({ resolvedAt: null, resolvedBy: null });

    // Comments are activity, not edits.
    const detail = (await owner.as('get', `/api/v1/ideas/${idea.id}`).expect(200)).body;
    expect(detail).toMatchObject({ commentCount: 5, openThreadCount: 1, updatedAt: idea.updatedAt });
    expect(new Date(detail.lastActivityAt).getTime()).toBeGreaterThan(new Date(idea.lastActivityAt).getTime());
  });

  it('notifies the author and everyone in the discussion, linking to the comment', async () => {
    await app.get(OutboxDispatcher).drain();
    expect(await notifications(owner)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'idea.commented', title: 'Team admin commented on Open a Pune office', link: `/ideas/${idea.id}?comment=${general.id}` }),
        expect.objectContaining({ type: 'idea.commented', title: 'Team admin commented on “three” in Open a Pune office', link: `/ideas/${idea.id}?thread=${thread.id}` }),
      ]),
    );
    expect(await notifications(admin)).toContainEqual(
      expect.objectContaining({ title: 'Test Owner replied about “three” in Open a Pune office', link: `/ideas/${idea.id}?thread=${thread.id}` }),
    );
    expect((await notifications(employee)).some((n) => n.type.startsWith('idea.'))).toBe(false);
  });

  it('lets authors edit their own comments, and authors or idea managers delete them', async () => {
    const edited = await admin.as('patch', `/api/v1/idea-comments/${general.id}`).send({ body: 'Who would run the Pune office?' }).expect(200);
    expect(edited.body).toMatchObject({ body: 'Who would run the Pune office?', editedAt: expect.any(String) });
    expect((await owner.as('patch', `/api/v1/idea-comments/${general.id}`).send({ body: 'Changed' }).expect(403)).body.code).toBe('COMMENT_EDIT_FORBIDDEN');
    expect((await contributor.as('delete', `/api/v1/idea-comments/${general.id}`).expect(403)).body.code).toBe('COMMENT_DELETE_FORBIDDEN');
    await owner.as('delete', `/api/v1/idea-comments/${general.id}`).expect(204);
    // Deleting a thread's first comment deletes its replies.
    await admin.as('delete', `/api/v1/idea-comments/${thread.id}`).expect(204);
    expect((await owner.as('get', `/api/v1/ideas/${idea.id}/comments`).expect(200)).body).toEqual([]);
  });

  it('limits ideas to roles that include them, and edits to the author or an idea manager', async () => {
    for (const path of ['/api/v1/ideas', '/api/v1/idea-groups', `/api/v1/ideas/${idea.id}`]) await employee.as('get', path).expect(403);
    await employee.as('post', `/api/v1/ideas/${idea.id}/comments`).send({ body: 'Hi' }).expect(403);
    await employee.as('post', '/api/v1/idea-images').attach('file', PNG, 'plan.png').expect(403);

    const ownersIdea = await contributor.as('get', `/api/v1/ideas/${idea.id}`).expect(200);
    expect(ownersIdea.body).toMatchObject({ canEdit: false, canDelete: false });
    expect((await contributor.as('patch', `/api/v1/ideas/${idea.id}`).send({ title: 'Hijacked' }).expect(403)).body.code).toBe('IDEA_EDIT_FORBIDDEN');
    await contributor.as('delete', `/api/v1/ideas/${idea.id}`).expect(403);

    const own = await contributor.as('post', '/api/v1/ideas').send({ title: 'Team offsite' }).expect(201);
    expect(own.body).toMatchObject({ body: '', canEdit: true });
    const managed = await admin.as('patch', `/api/v1/ideas/${own.body.id}`).send({ body: 'Goa, in March.' }).expect(200);
    expect(managed.body).toMatchObject({ body: 'Goa, in March.', author: { membershipId: contributor.membershipId }, updatedBy: { membershipId: admin.membershipId } });
    await contributor.as('delete', `/api/v1/ideas/${own.body.id}`).expect(204);
    await contributor.as('get', `/api/v1/ideas/${own.body.id}`).expect(404);
  });

  it('refuses to overwrite an edit saved since the editor opened the idea', async () => {
    const base = (await owner.as('get', `/api/v1/ideas/${idea.id}`).expect(200)).body.updatedAt;
    const first = await admin.as('patch', `/api/v1/ideas/${idea.id}`).send({ body: `${idea.body}\n\nBudget: ₹2L a month.`, baseUpdatedAt: base }).expect(200);
    expect(first.body.updatedAt).not.toBe(base);
    expect((await owner.as('patch', `/api/v1/ideas/${idea.id}`).send({ title: 'Open a Pune office in 2027', baseUpdatedAt: base }).expect(409)).body.code).toBe('IDEA_CHANGED');
    const overwritten = await owner.as('patch', `/api/v1/ideas/${idea.id}`).send({ title: 'Open a Pune office in 2027' }).expect(200);
    expect(overwritten.body).toMatchObject({ title: 'Open a Pune office in 2027', body: expect.stringContaining('Budget') });
  });

  it('stores images by their content, serves them to the company and deletes them with the idea', async () => {
    const upload = await owner.as('post', '/api/v1/idea-images').attach('file', PNG, { filename: 'plan.png', contentType: 'image/png' }).expect(201);
    expect(upload.body).toMatchObject({ url: `/api/v1/idea-images/${upload.body.id}`, contentType: 'image/png', size: PNG.length });
    const served = await admin.as('get', upload.body.url).buffer(true).parse(binary).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0);

    const html = Buffer.from('<html><script>alert(1)</script></html>');
    expect((await owner.as('post', '/api/v1/idea-images').attach('file', html, { filename: 'cat.png', contentType: 'image/png' }).expect(400)).body.code).toBe('UNSUPPORTED_IMAGE');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await owner.as('post', '/api/v1/idea-images').attach('file', svg, { filename: 'logo.svg', contentType: 'image/svg+xml' }).expect(400);
    await owner.as('post', '/api/v1/idea-images').attach('file', Buffer.alloc(IDEA_IMAGE_MAX_BYTES + 1), { filename: 'huge.png', contentType: 'image/png' }).expect(413);
    expect((await owner.as('post', '/api/v1/idea-images').expect(400)).body.code).toBe('IMAGE_REQUIRED');

    const withImage = await owner.as('post', '/api/v1/ideas').send({ title: 'Office floor plan', body: `Draft layout:\n\n![Floor plan](${upload.body.url})` }).expect(201);
    const stored = await db.tenant((tx) => tx.ideaImage.findUniqueOrThrow({ where: { id: upload.body.id }, select: { ideaId: true } }), { tenantId: owner.tenantId });
    expect(stored.ideaId).toBe(withImage.body.id);
    await owner.as('delete', `/api/v1/ideas/${withImage.body.id}`).expect(204);
    await admin.as('get', upload.body.url).expect(404);
  });

  it("keeps each company's ideas, comments and images to itself", async () => {
    const comment = await admin.as('post', `/api/v1/ideas/${idea.id}/comments`).send({ body: 'Between us' }).expect(201);
    const image = await owner.as('post', '/api/v1/idea-images').attach('file', PNG, 'plan.png').expect(201);
    await other.as('get', `/api/v1/ideas/${idea.id}`).expect(404);
    await other.as('get', `/api/v1/ideas/${idea.id}/comments`).expect(404);
    await other.as('post', `/api/v1/ideas/${idea.id}/comments`).send({ body: 'Hello?' }).expect(404);
    await other.as('patch', `/api/v1/idea-comments/${comment.body.id}`).send({ body: 'Mine' }).expect(404);
    await other.as('delete', `/api/v1/idea-groups/${group.id}`).expect(404);
    await other.as('get', image.body.url).expect(404);
    expect((await other.as('get', '/api/v1/ideas').expect(200)).body.total).toBe(0);
  });

  it('keeps the ideas of a deleted group, without a group', async () => {
    await owner.as('delete', `/api/v1/idea-groups/${group.id}`).expect(204);
    expect((await owner.as('get', `/api/v1/ideas/${idea.id}`).expect(200)).body.group).toBeNull();
    expect((await owner.as('get', '/api/v1/idea-groups').expect(200)).body).toMatchObject({ groups: [], ungroupedIdeas: 2 });
  });
});
