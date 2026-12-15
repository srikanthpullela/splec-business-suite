import type { NestExpressApplication } from '@nestjs/platform-express';
import { addMember, createTestApp, registerCompany, type TestCompany } from './helpers';

/** A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe('Assets (e2e)', () => {
  let app: NestExpressApplication;
  let owner: TestCompany;
  let other: TestCompany;
  let admin: TestCompany;
  let employee: TestCompany;
  let developer: TestCompany;
  /** May look at assets but not change them. */
  let viewer: TestCompany;

  beforeAll(async () => {
    app = await createTestApp();
    [owner, other] = await Promise.all([registerCompany(app), registerCompany(app)]);
    const role = await owner.as('post', '/api/v1/roles').send({ name: 'Asset viewer', permissions: ['assets.view'] }).expect(201);
    [admin, employee, developer, viewer] = await Promise.all([
      addMember(app, owner, 'admin'),
      addMember(app, owner, 'employee'),
      addMember(app, owner, 'employee'),
      addMember(app, owner, role.body.key),
    ]);
  });

  afterAll(async () => app.close());

  const laptop = (extra: Record<string, unknown> = {}) => ({
    name: 'MacBook Pro 14 (M3)',
    category: 'LAPTOP',
    brand: 'Apple',
    model: 'A2992',
    serialNumber: `C02-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
    purchaseDate: '2026-04-10',
    purchaseCost: 189900,
    vendor: 'Imagine Store',
    warrantyUntil: isoDay(20),
    ...extra,
  });

  it('keeps a register of equipment that only directors can see, with tags that are never reused', async () => {
    const first = await owner.as('post', '/api/v1/assets').send(laptop()).expect(201);
    expect(first.body).toMatchObject({ tag: 'AST-0001', status: 'IN_STOCK', purchaseCost: '189900.00', currency: 'INR', assignedTo: null, assignments: [], attachments: [] });
    const phone = await admin.as('post', '/api/v1/assets').send({ name: 'Pixel 9', category: 'PHONE', purchaseCost: '64999', warrantyUntil: isoDay(-3) }).expect(201);
    expect(phone.body.tag).toBe('AST-0002');
    const spare = await owner.as('post', '/api/v1/assets').send({ name: 'Spare monitor', category: 'MONITOR', status: 'RETIRED', purchaseCost: 12000 }).expect(201);
    await owner.as('delete', `/api/v1/assets/${spare.body.id}`).expect(204);
    expect((await owner.as('post', '/api/v1/assets').send({ name: 'Dell U2723QE', category: 'MONITOR' }).expect(201)).body.tag).toBe('AST-0004');

    const bySerial = await viewer.as('get', `/api/v1/assets?q=${first.body.serialNumber.toLowerCase()}`).expect(200);
    expect(bySerial.body.items.map((a: { id: string }) => a.id)).toEqual([first.body.id]);
    expect((await viewer.as('get', '/api/v1/assets?q=ast-0002').expect(200)).body.items.map((a: { tag: string }) => a.tag)).toEqual(['AST-0002']);
    expect((await viewer.as('get', '/api/v1/assets?category=PHONE,MONITOR&sort=number').expect(200)).body.items.map((a: { tag: string }) => a.tag)).toEqual(['AST-0002', 'AST-0004']);
    expect((await viewer.as('get', '/api/v1/assets?warranty=expiring').expect(200)).body.items.map((a: { tag: string }) => a.tag)).toEqual(['AST-0001']);
    expect((await viewer.as('get', '/api/v1/assets?warranty=expired').expect(200)).body.items.map((a: { tag: string }) => a.tag)).toEqual(['AST-0002']);

    const summary = await viewer.as('get', '/api/v1/assets/summary').expect(200);
    expect(summary.body).toMatchObject({ total: 3, currency: 'INR', value: '254899.00', warrantyExpiring: 1, warrantyExpired: 1 });
    expect(summary.body.byStatus).toEqual([{ status: 'IN_STOCK', count: 3 }]);

    await employee.as('get', '/api/v1/assets').expect(403);
    await employee.as('get', `/api/v1/assets/${first.body.id}`).expect(403);
    await viewer.as('post', '/api/v1/assets').send(laptop()).expect(403);
    await viewer.as('patch', `/api/v1/assets/${first.body.id}`).send({ location: 'Home' }).expect(403);
    await other.as('get', `/api/v1/assets/${first.body.id}`).expect(404);
    expect((await other.as('get', '/api/v1/assets').expect(200)).body.total).toBe(0);
    expect((await other.as('post', '/api/v1/assets').send(laptop()).expect(201)).body.tag).toBe('AST-0001');

    const edited = await owner.as('patch', `/api/v1/assets/${first.body.id}`).send({ location: 'Hyderabad office', purchaseCost: null, warrantyUntil: '' }).expect(200);
    expect(edited.body).toMatchObject({ location: 'Hyderabad office', purchaseCost: null, warrantyUntil: null });
    const audit = await owner.as('get', '/api/v1/audit-logs?entityType=asset&pageSize=100').expect(200);
    expect(audit.body.items.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['asset.created', 'asset.updated', 'asset.deleted']));
  });

  it('hands assets over and back, keeping who had them and when', async () => {
    const created = await owner.as('post', '/api/v1/assets').send(laptop({ name: 'ThinkPad T14' })).expect(201);
    const id = created.body.id;

    const given = await owner.as('post', `/api/v1/assets/${id}/assign`).send({ membershipId: employee.membershipId, assignedOn: '2026-11-02', note: 'With charger' }).expect(200);
    expect(given.body).toMatchObject({ status: 'ASSIGNED', assignedOn: '2026-11-02', assignedTo: { membershipId: employee.membershipId } });
    expect(given.body.assignments).toEqual([expect.objectContaining({ assignedOn: '2026-11-02', returnedOn: null, note: 'With charger' })]);
    expect((await owner.as('post', `/api/v1/assets/${id}/assign`).send({ membershipId: employee.membershipId }).expect(409)).body.code).toBe('ALREADY_ASSIGNED');
    expect((await owner.as('patch', `/api/v1/assets/${id}`).send({ status: 'RETIRED' }).expect(409)).body.code).toBe('ASSET_ASSIGNED');
    const mine = await owner.as('get', `/api/v1/assets?assignedToId=${employee.membershipId}`).expect(200);
    expect(mine.body.items.map((a: { id: string }) => a.id)).toEqual([id]);

    expect((await owner.as('post', `/api/v1/assets/${id}/assign`).send({ membershipId: developer.membershipId, assignedOn: '2026-10-01' }).expect(400)).body.code).toBe('INVALID_DATE');
    const handedOver = await owner.as('post', `/api/v1/assets/${id}/assign`).send({ membershipId: developer.membershipId, assignedOn: '2026-12-01' }).expect(200);
    expect(handedOver.body.assignedTo.membershipId).toBe(developer.membershipId);
    expect(handedOver.body.assignments).toEqual([
      expect.objectContaining({ member: expect.objectContaining({ membershipId: developer.membershipId }), assignedOn: '2026-12-01', returnedOn: null }),
      expect.objectContaining({ member: expect.objectContaining({ membershipId: employee.membershipId }), returnedOn: '2026-12-01', returnNote: expect.stringContaining('Handed over to') }),
    ]);

    const back = await owner.as('post', `/api/v1/assets/${id}/return`).send({ status: 'IN_REPAIR', returnedOn: '2026-12-10', note: 'Keyboard sticks' }).expect(200);
    expect(back.body).toMatchObject({ status: 'IN_REPAIR', assignedTo: null, assignedOn: null });
    expect(back.body.assignments[0]).toMatchObject({ returnedOn: '2026-12-10', returnNote: 'Keyboard sticks' });
    expect((await owner.as('post', `/api/v1/assets/${id}/return`).send({}).expect(409)).body.code).toBe('NOT_ASSIGNED');
    expect((await owner.as('get', '/api/v1/assets?assignedToId=none&status=IN_REPAIR').expect(200)).body.items.map((a: { id: string }) => a.id)).toContain(id);

    expect((await owner.as('post', `/api/v1/assets/${id}/assign`).send({ membershipId: other.membershipId }).expect(400)).body.code).toBe('INVALID_MEMBER');
    await owner.as('patch', `/api/v1/assets/${id}`).send({ status: 'LOST' }).expect(200);
    expect((await owner.as('post', `/api/v1/assets/${id}/assign`).send({ membershipId: employee.membershipId }).expect(409)).body.code).toBe('ASSET_UNAVAILABLE');

    const handed = await owner.as('post', '/api/v1/assets').send({ name: 'Logitech MX Keys', category: 'ACCESSORY', assignedToId: developer.membershipId }).expect(201);
    expect(handed.body).toMatchObject({ status: 'ASSIGNED', assignedTo: { membershipId: developer.membershipId } });
    expect(handed.body.assignments).toHaveLength(1);
    await owner.as('post', '/api/v1/assets').send({ name: 'Old phone', category: 'PHONE', assignedToId: developer.membershipId, status: 'RETIRED' }).expect(400);
    await owner.as('post', '/api/v1/assets').send({ name: 'Ghost', category: 'OTHER', assignedToId: other.membershipId }).expect(400);

    const audit = await owner.as('get', '/api/v1/audit-logs?entityType=asset&pageSize=100').expect(200);
    expect(audit.body.items.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['asset.assigned', 'asset.returned']));
  });

  it('keeps photos, invoices and warranty cards with the asset', async () => {
    const asset = (await owner.as('post', '/api/v1/assets').send(laptop({ name: 'Dell XPS 13' })).expect(201)).body;
    const photo = await owner.as('post', `/api/v1/attachments?assetId=${asset.id}`).attach('file', PNG, 'xps.png').expect(201);
    expect(photo.body).toMatchObject({ fileName: 'xps.png', canDelete: true });
    expect((await viewer.as('get', `/api/v1/assets/${asset.id}`).expect(200)).body).toMatchObject({ fileCount: 1, attachments: [expect.objectContaining({ id: photo.body.id, canDelete: false })] });
    await viewer.as('get', photo.body.url).expect(200);
    await employee.as('get', photo.body.url).expect(404);
    await viewer.as('post', `/api/v1/attachments?assetId=${asset.id}`).attach('file', PNG, 'x.png').expect(403);
    await viewer.as('delete', `/api/v1/attachments/${photo.body.id}`).expect(403);
    await other.as('get', photo.body.url).expect(404);
    expect((await owner.as('get', '/api/v1/audit-logs?entityType=asset&pageSize=100').expect(200)).body.items.map((e: { action: string }) => e.action)).toContain('asset.attachment_added');

    // Files added while filling in a new asset are linked when it is saved.
    const invoice = (await admin.as('post', '/api/v1/attachments').attach('file', PNG, 'invoice.png').expect(201)).body;
    const withFile = await admin.as('post', '/api/v1/assets').send({ name: 'iPad Air', category: 'TABLET', attachmentIds: [invoice.id] }).expect(201);
    expect(withFile.body.attachments.map((a: { id: string }) => a.id)).toEqual([invoice.id]);

    await owner.as('delete', `/api/v1/assets/${asset.id}`).expect(204);
    await owner.as('get', photo.body.url).expect(404);
  });
});
