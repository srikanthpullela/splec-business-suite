import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { PrismaService } from '../src/core/db/prisma.service';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

interface Stage {
  id: string;
  name: string;
  type: 'OPEN' | 'WON' | 'LOST';
  leadCount: number;
  totalValue: string;
  leads?: { id: string }[];
}

describe('CRM (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany;
  let b: TestCompany;
  let stagesA: Stage[];

  beforeAll(async () => {
    app = await createTestApp();
    [a, b] = await Promise.all([registerCompany(app), registerCompany(app)]);
    stagesA = (await a.as('get', '/api/v1/pipeline/stages').expect(200)).body;
  });

  afterAll(async () => app.close());

  /** Creates a user + membership with a system role directly in the DB and signs them in. */
  async function memberWithRole(company: TestCompany, roleKey: string): Promise<TestCompany> {
    const email = `${roleKey}+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    const user = await app.get(PrismaService).user.create({
      data: { email, passwordHash, firstName: 'Team', lastName: roleKey, emailVerifiedAt: new Date() },
    });
    await app.get(Db).tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: company.tenantId, key: roleKey } });
        await tx.membership.create({ data: { tenantId: company.tenantId, userId: user.id, roleId: role.id } });
      },
      { tenantId: company.tenantId, userId: user.id },
    );
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  const stage = (type: Stage['type'], name?: string) => stagesA.find((s) => s.type === type && (!name || s.name === name))!;

  it('seeds the default pipeline in order', () => {
    expect(stagesA.map((s) => s.name)).toEqual(['New Lead', 'Contacted', 'Qualified', 'Discussion', 'Proposal Sent', 'Negotiation', 'Won', 'Lost']);
  });

  it('creates a lead in the first open stage and shows it on the board', async () => {
    const res = await a
      .as('post', '/api/v1/leads')
      .send({
        contactName: 'Asha Rao',
        companyName: 'Acme Robotics',
        email: 'Asha@Acme.test',
        phone: '+91 98765 43210',
        source: 'REFERRAL',
        interestedServices: ['Mobile app', 'Mobile app'],
        budget: '250000.5',
        assignedToId: a.membershipId,
        followUpAt: new Date(Date.now() + 86_400_000).toISOString(),
        tags: ['hot'],
      })
      .expect(201);
    expect(res.body).toMatchObject({
      title: 'Acme Robotics — Mobile app',
      email: 'asha@acme.test',
      budget: '250000.50',
      interestedServices: ['Mobile app'],
      stage: { name: 'New Lead', type: 'OPEN' },
      assignedTo: { membershipId: a.membershipId },
    });

    const board = await a.as('get', '/api/v1/leads/board').expect(200);
    const first = board.body.stages[0];
    expect(first.name).toBe('New Lead');
    expect(first.leads.map((l: { id: string }) => l.id)).toContain(res.body.id);
    expect(first.leadCount).toBe(1);
    expect(first.totalValue).toBe('250000.50');

    const list = await a.as('get', '/api/v1/leads?q=acme&assignedToId=me&followUpDue=true').expect(200);
    expect(list.body.total).toBe(1);
  });

  it('moves a lead with an activity logged, requires a lost reason and reorders within a stage', async () => {
    const lead = (await a.as('post', '/api/v1/leads').send({ contactName: 'Ravi Kumar', email: 'ravi@solo.test' }).expect(201)).body;
    const contacted = stage('OPEN', 'Contacted');
    const moved = await a.as('post', `/api/v1/leads/${lead.id}/move`).send({ stageId: contacted.id }).expect(200);
    expect(moved.body.stage.name).toBe('Contacted');

    const acts = await a.as('get', `/api/v1/leads/${lead.id}/activities`).expect(200);
    expect(acts.body.items[0]).toMatchObject({ type: 'STAGE_CHANGE', content: 'Moved from New Lead to Contacted' });

    await a.as('post', `/api/v1/leads/${lead.id}/activities`).send({ type: 'CALL', content: 'Intro call done' }).expect(201);
    await a.as('post', `/api/v1/leads/${lead.id}/activities`).send({ type: 'STAGE_CHANGE', content: 'forged' }).expect(400);

    const lostRes = await a.as('post', `/api/v1/leads/${lead.id}/move`).send({ stageId: stage('LOST').id }).expect(400);
    expect(lostRes.body.code).toBe('LOST_REASON_REQUIRED');
    const lost = await a.as('post', `/api/v1/leads/${lead.id}/move`).send({ stageId: stage('LOST').id, lostReason: 'Budget' }).expect(200);
    expect(lost.body).toMatchObject({ lostReason: 'Budget', wonAt: null });
    expect(lost.body.lostAt).toBeTruthy();

    // Back to open clears the lost markers; then reorder to the top of the column.
    const other = (await a.as('post', '/api/v1/leads').send({ contactName: 'Other', stageId: contacted.id }).expect(201)).body;
    const back = await a.as('post', `/api/v1/leads/${lead.id}/move`).send({ stageId: contacted.id, position: 0 }).expect(200);
    expect(back.body).toMatchObject({ lostAt: null, lostReason: null });
    expect(back.body.position).toBeLessThan(other.position);

    const detail = await a.as('get', `/api/v1/leads/${lead.id}`).expect(200);
    expect(detail.body.activitiesCount).toBe(4);
  });

  it('converts a lead into a client + primary contact and marks it won; a second lead links without duplicating', async () => {
    const lead = (
      await a.as('post', '/api/v1/leads').send({ contactName: 'Meera Iyer', companyName: 'Zenith Labs', email: 'meera@zenith.test', budget: 1000 }).expect(201)
    ).body;
    const conv = await a.as('post', `/api/v1/leads/${lead.id}/convert`).send({}).expect(200);
    expect(conv.body.linkedExisting).toBe(false);
    expect(conv.body.client).toMatchObject({ name: 'Zenith Labs', type: 'COMPANY', email: 'meera@zenith.test', source: 'MANUAL', convertedFromLeadId: lead.id });
    expect(conv.body.lead.stage.type).toBe('WON');
    expect(conv.body.lead.wonAt).toBeTruthy();
    expect(conv.body.lead.convertedClientId).toBe(conv.body.client.id);
    const clientId = conv.body.client.id;

    const contacts = await a.as('get', `/api/v1/clients/${clientId}/contacts`).expect(200);
    expect(contacts.body).toEqual([expect.objectContaining({ name: 'Meera Iyer', email: 'meera@zenith.test', isPrimary: true })]);
    await a.as('post', `/api/v1/leads/${lead.id}/convert`).send({}).expect(409);

    // Second lead from the same customer (email differs in case) → duplicate detected.
    const lead2 = (await a.as('post', '/api/v1/leads').send({ contactName: 'Meera Iyer', companyName: 'zenith labs', email: 'MEERA@zenith.test' }).expect(201)).body;
    const dups = await a.as('get', `/api/v1/leads/${lead2.id}/duplicates`).expect(200);
    expect(dups.body).toEqual([expect.objectContaining({ id: clientId, matchedOn: ['email', 'name'] })]);
    const blocked = await a.as('post', `/api/v1/leads/${lead2.id}/convert`).send({}).expect(409);
    expect(blocked.body.code).toBe('DUPLICATE_CLIENT');

    const linked = await a.as('post', `/api/v1/leads/${lead2.id}/convert`).send({ existingClientId: clientId }).expect(200);
    expect(linked.body).toMatchObject({ linkedExisting: true, client: { id: clientId } });
    const clients = await a.as('get', '/api/v1/clients?q=zenith').expect(200);
    expect(clients.body.total).toBe(1);
    expect((await a.as('get', `/api/v1/clients/${clientId}/contacts`).expect(200)).body).toHaveLength(1);

    const history = await a.as('get', `/api/v1/clients/${clientId}/activities`).expect(200);
    expect(history.body.items.some((i: { type: string }) => i.type === 'STAGE_CHANGE')).toBe(true);

    const analytics = await a.as('get', '/api/v1/crm/analytics').expect(200);
    expect(analytics.body.totals.won).toBeGreaterThanOrEqual(2);
    expect(analytics.body.wonByMonth).toHaveLength(6);
    expect(analytics.body.wonByMonth.at(-1).count).toBeGreaterThanOrEqual(2);
  });

  it('manages clients: GSTIN state derivation, contacts with a single primary, stats', async () => {
    await a.as('post', '/api/v1/clients').send({ name: 'Bad GST', gstin: '12345' }).expect(400);
    const created = await a.as('post', '/api/v1/clients').send({ name: 'Hyd Tech Pvt Ltd', gstin: '36aabcs1429b1z5', paymentTermsDays: 30 }).expect(201);
    expect(created.body).toMatchObject({ gstin: '36AABCS1429B1Z5', stateCode: '36', state: 'Telangana', pan: 'AABCS1429B', outstanding: '0.00' });
    const id = created.body.id;

    const c1 = (await a.as('post', `/api/v1/clients/${id}/contacts`).send({ name: 'First' }).expect(201)).body;
    expect(c1.isPrimary).toBe(true);
    const c2 = (await a.as('post', `/api/v1/clients/${id}/contacts`).send({ name: 'Second', isPrimary: true }).expect(201)).body;
    const contacts = (await a.as('get', `/api/v1/clients/${id}/contacts`).expect(200)).body;
    expect(contacts.filter((c: { isPrimary: boolean }) => c.isPrimary).map((c: { id: string }) => c.id)).toEqual([c2.id]);

    const detail = await a.as('get', `/api/v1/clients/${id}`).expect(200);
    expect(detail.body).toMatchObject({ primaryContact: { id: c2.id }, stats: { projects: 0, totalInvoiced: '0.00', outstanding: '0.00' } });

    const patched = await a.as('patch', `/api/v1/clients/${id}`).send({ status: 'INACTIVE', notes: 'Paused' }).expect(200);
    expect(patched.body.status).toBe('INACTIVE');
    await a.as('delete', `/api/v1/clients/${id}`).expect(204);
    await a.as('get', `/api/v1/clients/${id}`).expect(404);
  });

  it('enforces pipeline stage invariants', async () => {
    const won = stage('WON');
    const lost = stage('LOST');
    await a.as('delete', `/api/v1/pipeline/stages/${lost.id}`).expect(400);
    await a.as('patch', `/api/v1/pipeline/stages/${won.id}`).send({ type: 'OPEN' }).expect(409); // has leads
    await a.as('delete', `/api/v1/pipeline/stages/${stage('OPEN', 'New Lead').id}`).expect(409); // has leads
    await a.as('post', '/api/v1/pipeline/stages').send({ name: 'contacted' }).expect(409);

    const added = (await a.as('post', '/api/v1/pipeline/stages').send({ name: 'Demo', color: '#123abc' }).expect(201)).body;
    let stages: Stage[] = (await a.as('get', '/api/v1/pipeline/stages').expect(200)).body;
    expect(stages.findIndex((s) => s.id === added.id)).toBe(6); // before Won/Lost
    const ids = stages.map((s) => s.id).reverse();
    stages = (await a.as('post', '/api/v1/pipeline/stages/reorder').send({ ids }).expect(200)).body;
    expect(stages.map((s) => s.id)).toEqual(ids);
    await a.as('post', '/api/v1/pipeline/stages/reorder').send({ ids: ids.slice(1) }).expect(400);
    await a.as('delete', `/api/v1/pipeline/stages/${added.id}`).expect(204);
  });

  it('isolates tenants: company B cannot read, change or reference company A records', async () => {
    const lead = (await a.as('post', '/api/v1/leads').send({ contactName: 'Secret Lead' }).expect(201)).body;
    const client = (await a.as('post', '/api/v1/clients').send({ name: 'Secret Client' }).expect(201)).body;
    const stagesB: Stage[] = (await b.as('get', '/api/v1/pipeline/stages').expect(200)).body;

    await b.as('get', `/api/v1/leads/${lead.id}`).expect(404);
    await b.as('patch', `/api/v1/leads/${lead.id}`).send({ contactName: 'Hacked' }).expect(404);
    await b.as('post', `/api/v1/leads/${lead.id}/move`).send({ stageId: stagesB[1].id }).expect(404);
    await b.as('get', `/api/v1/leads/${lead.id}/activities`).expect(404);
    await b.as('delete', `/api/v1/leads/${lead.id}`).expect(404);
    await b.as('get', `/api/v1/clients/${client.id}`).expect(404);
    await b.as('patch', `/api/v1/clients/${client.id}`).send({ name: 'Hacked' }).expect(404);
    await b.as('get', `/api/v1/clients/${client.id}/contacts`).expect(404);
    await b.as('patch', `/api/v1/pipeline/stages/${stagesA[0].id}`).send({ name: 'Hacked' }).expect(404);

    // Referencing A's ids from B.
    await b.as('post', '/api/v1/leads').send({ contactName: 'X', assignedToId: a.membershipId }).expect(400);
    await b.as('post', '/api/v1/leads').send({ contactName: 'X', stageId: stagesA[0].id }).expect(400);
    await b.as('post', '/api/v1/clients').send({ name: 'X', ownerId: a.membershipId }).expect(400);
    const leadB = (await b.as('post', '/api/v1/leads').send({ contactName: 'B lead' }).expect(201)).body;
    await b.as('post', `/api/v1/leads/${leadB.id}/move`).send({ stageId: stagesA[1].id }).expect(400);
    await b.as('post', `/api/v1/leads/${leadB.id}/convert`).send({ existingClientId: client.id }).expect(404);

    const listB = await b.as('get', '/api/v1/leads?pageSize=100').expect(200);
    expect(listB.body.items.map((l: { id: string }) => l.id)).toEqual([leadB.id]);
    expect((await a.as('get', `/api/v1/leads/${lead.id}`).expect(200)).body.contactName).toBe('Secret Lead');
  });

  it('enforces permissions: an employee cannot create leads or view the pipeline', async () => {
    const employee = await memberWithRole(a, 'employee');
    await employee.as('post', '/api/v1/leads').send({ contactName: 'Nope' }).expect(403);
    await employee.as('get', '/api/v1/leads').expect(403);

    const sales = await memberWithRole(a, 'sales_manager');
    await sales.as('post', '/api/v1/leads').send({ contactName: 'Yes', assignedToId: sales.membershipId }).expect(201);
    await sales.as('delete', `/api/v1/clients/${(await a.as('post', '/api/v1/clients').send({ name: 'Keep' }).expect(201)).body.id}`).expect(403);
  });
});
