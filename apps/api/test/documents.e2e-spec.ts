import type { NestExpressApplication } from '@nestjs/platform-express';
import { DOCUMENT_MAX_BYTES } from '@splec/shared';
import { Db } from '../src/core/db/db.service';
import { addMember, createTestApp, registerCompany, type TestCompany } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.7\n% signed copy\n%%EOF\n');
/** The first bytes of an Office Open XML file (a ZIP container). */
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 20, 0, 6, 0]), Buffer.from('[Content_Types].xml word/document.xml')]);

const binary = (res: unknown, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  const stream = res as NodeJS.ReadableStream;
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
};

describe('Documents (e2e)', () => {
  let app: NestExpressApplication;
  let owner: TestCompany;
  let other: TestCompany;
  let employee: TestCompany;
  /** May open documents but not change them. */
  let reader: TestCompany;

  beforeAll(async () => {
    app = await createTestApp();
    [owner, other] = await Promise.all([registerCompany(app), registerCompany(app)]);
    const role = await owner.as('post', '/api/v1/roles').send({ name: 'Document reader', permissions: ['documents.view'] }).expect(201);
    [employee, reader] = await Promise.all([addMember(app, owner, 'employee'), addMember(app, owner, role.body.key)]);
  });

  afterAll(async () => app.close());

  const upload = (who: TestCompany, file: Buffer, name: string, query = '') => who.as('post', `/api/v1/documents${query}`).attach('file', file, name);

  it('organises folders: unique names per folder, nesting limit, only empty folders deleted', async () => {
    const contracts = (await owner.as('post', '/api/v1/document-folders').send({ name: 'Contracts' }).expect(201)).body;
    expect((await owner.as('post', '/api/v1/document-folders').send({ name: 'contracts' }).expect(409)).body.code).toBe('FOLDER_EXISTS');
    await owner.as('post', '/api/v1/document-folders').send({ name: 'a/b' }).expect(400);
    const zenith = (await owner.as('post', '/api/v1/document-folders').send({ name: 'Zenith Retail', parentId: contracts.id }).expect(201)).body;
    await owner.as('post', '/api/v1/document-folders').send({ name: 'Contracts', parentId: zenith.id }).expect(201);

    let parentId = zenith.id;
    for (let depth = 3; depth <= 6; depth++) parentId = (await owner.as('post', '/api/v1/document-folders').send({ name: `Level ${depth}`, parentId }).expect(201)).body.id;
    expect((await owner.as('post', '/api/v1/document-folders').send({ name: 'Too deep', parentId }).expect(400)).body.code).toBe('FOLDER_TOO_DEEP');

    expect((await owner.as('patch', `/api/v1/document-folders/${zenith.id}`).send({ name: 'Zenith' }).expect(200)).body.name).toBe('Zenith');
    expect((await owner.as('delete', `/api/v1/document-folders/${contracts.id}`).expect(409)).body.code).toBe('FOLDER_NOT_EMPTY');
    const folders = (await reader.as('get', '/api/v1/document-folders').expect(200)).body;
    expect(folders.find((f: { id: string }) => f.id === contracts.id)).toMatchObject({ name: 'Contracts', parentId: null, folderCount: 1, documentCount: 0 });
    await reader.as('post', '/api/v1/document-folders').send({ name: 'Mine' }).expect(403);
    await employee.as('get', '/api/v1/document-folders').expect(403);
    expect((await other.as('get', '/api/v1/document-folders').expect(200)).body).toEqual([]);
    const empty = (await owner.as('post', '/api/v1/document-folders').send({ name: 'Old stuff' }).expect(201)).body;
    await owner.as('delete', `/api/v1/document-folders/${empty.id}`).expect(204);
  });

  it('keeps files by their real type, serves them, and keeps every version', async () => {
    const folder = (await owner.as('post', '/api/v1/document-folders').send({ name: 'Policies' }).expect(201)).body;
    const leave = await upload(owner, PDF, 'Leave policy 2027.pdf', `?folderId=${folder.id}`).expect(201);
    expect(leave.body).toMatchObject({ kind: 'FILE', name: 'Leave policy 2027', fileName: 'Leave policy 2027.pdf', contentType: 'application/pdf', version: 1, folderId: folder.id });
    expect(leave.body.versions).toEqual([expect.objectContaining({ number: 1, size: PDF.length })]);
    const handbook = await upload(owner, DOCX, 'Handbook.DOCX', `?folderId=${folder.id}`).expect(201);
    expect(handbook.body).toMatchObject({ fileName: 'Handbook.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

    expect((await upload(owner, Buffer.from('MZ\x90\x00 program'), 'tool.exe').expect(400)).body.code).toBe('UNSUPPORTED_FILE');
    expect((await upload(owner, Buffer.from('<html><script>alert(1)</script></html>'), 'notes.txt').expect(400)).body.code).toBe('UNSUPPORTED_FILE');
    await upload(owner, Buffer.alloc(DOCUMENT_MAX_BYTES + 1, 0x41), 'big.txt').expect(413);
    await upload(reader, PDF, 'x.pdf').expect(403);

    const inFolder = await reader.as('get', `/api/v1/documents?folderId=${folder.id}`).expect(200);
    expect(inFolder.body.items.map((d: { name: string }) => d.name)).toEqual(['Handbook', 'Leave policy 2027']);
    expect((await reader.as('get', '/api/v1/documents?q=leave').expect(200)).body.items.map((d: { id: string }) => d.id)).toEqual([leave.body.id]);

    const pdf = await reader.as('get', leave.body.fileUrl).buffer(true).parse(binary).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/^inline; filename="Leave policy 2027.pdf"/);
    expect(pdf.headers['cache-control']).toContain('immutable');
    expect(Buffer.compare(pdf.body as Buffer, PDF)).toBe(0);
    const docx = await reader.as('get', `/api/v1/documents/${handbook.body.id}/file`).expect(200);
    expect(docx.headers['content-disposition']).toMatch(/^attachment;/);
    expect(docx.headers['cache-control']).toBe('private, no-cache');

    const v2 = await owner.as('post', `/api/v1/documents/${leave.body.id}/versions?note=${encodeURIComponent('Signed copy')}`).attach('file', PDF2, 'leave-policy-signed.pdf').expect(201);
    expect(v2.body).toMatchObject({ version: 2, fileName: 'leave-policy-signed.pdf', name: 'Leave policy 2027' });
    expect(v2.body.versions.map((v: { number: number; note: string | null }) => [v.number, v.note])).toEqual([[2, 'Signed copy'], [1, null]]);
    const latest = await reader.as('get', `/api/v1/documents/${leave.body.id}/file`).buffer(true).parse(binary).expect(200);
    expect(Buffer.compare(latest.body as Buffer, PDF2)).toBe(0);
    const first = await reader.as('get', `/api/v1/documents/${leave.body.id}/file?version=1`).buffer(true).parse(binary).expect(200);
    expect(Buffer.compare(first.body as Buffer, PDF)).toBe(0);
    expect((await owner.as('delete', `/api/v1/documents/${leave.body.id}/versions/2`).expect(409)).body.code).toBe('CURRENT_VERSION');
    expect((await owner.as('delete', `/api/v1/documents/${leave.body.id}/versions/1`).expect(200)).body.versions.map((v: { number: number }) => v.number)).toEqual([2]);
    await reader.as('get', `/api/v1/documents/${leave.body.id}/file?version=1`).expect(404);

    await other.as('get', `/api/v1/documents/${leave.body.id}`).expect(404);
    await other.as('get', leave.body.fileUrl).expect(404);
    await employee.as('get', leave.body.fileUrl).expect(403);

    await owner.as('delete', `/api/v1/documents/${handbook.body.id}`).expect(204);
    await reader.as('get', handbook.body.fileUrl).expect(404);
    const audit = await owner.as('get', '/api/v1/audit-logs?entityType=document&pageSize=100').expect(200);
    expect(audit.body.items.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['document.uploaded', 'document.version_added', 'document.version_deleted', 'document.deleted']));
  });

  it('keeps links, moves documents and ties them to clients and projects', async () => {
    const client = (await owner.as('post', '/api/v1/clients').send({ name: 'Zenith Retail' }).expect(201)).body;
    const link = await owner
      .as('post', '/api/v1/documents/links')
      .send({ name: 'Brand guidelines', url: 'https://drive.google.com/file/d/abc/view', description: 'Shared by the client', clientId: client.id })
      .expect(201);
    expect(link.body).toMatchObject({ kind: 'LINK', url: 'https://drive.google.com/file/d/abc/view', version: null, fileUrl: null, client: { id: client.id, name: 'Zenith Retail' }, versions: [] });
    await owner.as('post', '/api/v1/documents/links').send({ name: 'Bad', url: 'javascript:alert(1)' }).expect(400);
    expect((await owner.as('post', '/api/v1/documents/links').send({ name: 'Theirs', url: 'https://example.com', clientId: (await other.as('post', '/api/v1/clients').send({ name: 'Other co client' }).expect(201)).body.id }).expect(400)).body.code).toBe('INVALID_CLIENT');
    expect((await owner.as('post', `/api/v1/documents/${link.body.id}/versions`).attach('file', PDF, 'x.pdf').expect(409)).body.code).toBe('NOT_A_FILE');
    await reader.as('get', `/api/v1/documents/${link.body.id}/file`).expect(404);

    const msa = (await upload(owner, PDF, 'MSA.pdf', `?clientId=${client.id}`).expect(201)).body;
    expect((await owner.as('patch', `/api/v1/documents/${msa.id}`).send({ url: 'https://example.com' }).expect(400)).body.code).toBe('NOT_A_LINK');
    const folder = (await owner.as('post', '/api/v1/document-folders').send({ name: 'Clients' }).expect(201)).body;
    const moved = await owner.as('patch', `/api/v1/documents/${msa.id}`).send({ folderId: folder.id, name: 'Master services agreement' }).expect(200);
    expect(moved.body).toMatchObject({ folderId: folder.id, name: 'Master services agreement', fileName: 'MSA.pdf' });
    expect((await reader.as('get', `/api/v1/documents?clientId=${client.id}&sort=name`).expect(200)).body.items.map((d: { name: string }) => d.name)).toEqual(['Brand guidelines', 'Master services agreement']);
    expect((await reader.as('get', '/api/v1/documents?folderId=root&kind=LINK').expect(200)).body.items.map((d: { id: string }) => d.id)).toContain(link.body.id);
    expect((await owner.as('patch', `/api/v1/documents/${msa.id}`).send({ folderId: null }).expect(200)).body.folderId).toBeNull();
  });

  it('counts document files toward the company’s storage', async () => {
    const before = (await owner.as('get', '/api/v1/subscription').expect(200)).body.usage.storage.used;
    await upload(owner, PDF, 'Counted.pdf').expect(201);
    expect((await owner.as('get', '/api/v1/subscription').expect(200)).body.usage.storage.used).toBe(before + PDF.length);

    const filler = await app.get(Db).tenant(
      (tx) => tx.attachment.create({ data: { tenantId: owner.tenantId, fileName: 'filler.pdf', contentType: 'application/pdf', size: 500 * 1024 * 1024, data: new Uint8Array([1]) }, select: { id: true } }),
      { tenantId: owner.tenantId },
    );
    try {
      expect((await upload(owner, PDF, 'One more.pdf').expect(413)).body.code).toBe('STORAGE_FULL');
    } finally {
      await app.get(Db).tenant((tx) => tx.attachment.delete({ where: { id: filler.id } }), { tenantId: owner.tenantId });
    }
  });

  it('shows the shared storage left, by area and by person, to directors', async () => {
    const usage = (await owner.as('get', '/api/v1/subscription').expect(200)).body.usage.storage;
    const res = await reader.as('get', '/api/v1/subscription/storage').expect(200);
    expect(res.body).toMatchObject({ used: usage.used, limit: 500 * 1024 * 1024, left: 500 * 1024 * 1024 - usage.used, limitSource: 'server', planLimit: 50 * 1024 ** 3 });
    expect(res.body.byArea.map((a: { area: string }) => a.area).sort()).toEqual(['assets', 'documents', 'expenses', 'ideas', 'tickets', 'unsaved']);
    expect(res.body.byArea[0]).toMatchObject({ area: 'documents', bytes: usage.used });
    expect(res.body.byPerson).toEqual([expect.objectContaining({ member: expect.objectContaining({ membershipId: owner.membershipId }), bytes: usage.used })]);
    await employee.as('get', '/api/v1/subscription/storage').expect(403);
  });
});
