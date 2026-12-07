import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { Db } from '../src/core/db/db.service';
import { PrismaService } from '../src/core/db/prisma.service';
import { createTestApp, registerCompany, type TestCompany } from './helpers';

describe('Multi-tenancy & auth (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany;
  let b: TestCompany;

  beforeAll(async () => {
    app = await createTestApp();
    a = await registerCompany(app, 'Tenant A');
    b = await registerCompany(app, 'Tenant B');
  });

  afterAll(async () => app.close());

  it('every table with tenant_id has row-level security enabled AND forced', async () => {
    const prisma = app.get(PrismaService);
    const rows = await prisma.$queryRaw<{ table_name: string; rls: boolean; forced: boolean }[]>`
      SELECT c.relname AS table_name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'tenant_id')`;
    expect(rows.length).toBeGreaterThan(20);
    const unprotected = rows.filter((r) => !r.rls || !r.forced).map((r) => r.table_name);
    expect(unprotected).toEqual([]);
  });

  it('database role used by the app cannot bypass RLS', async () => {
    const prisma = app.get(PrismaService);
    const [role] = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('queries without tenant context see no tenant rows (fail closed)', async () => {
    const prisma = app.get(PrismaService);
    expect(await prisma.role.count()).toBe(0);
    expect(await prisma.membership.count()).toBe(0);
  });

  it('RLS hides another tenant’s rows even when queried by id', async () => {
    const db = app.get(Db);
    const leaked = await db.tenant((tx) => tx.membership.findUnique({ where: { id: b.membershipId } }), { tenantId: a.tenantId });
    expect(leaked).toBeNull();
    const own = await db.tenant((tx) => tx.membership.findUnique({ where: { id: a.membershipId } }), { tenantId: a.tenantId });
    expect(own?.tenantId).toBe(a.tenantId);
  });

  it('RLS rejects writes into another tenant', async () => {
    const db = app.get(Db);
    await expect(
      db.tenant((tx) => tx.department.create({ data: { tenantId: b.tenantId, name: 'Injected' } }), { tenantId: a.tenantId }),
    ).rejects.toThrow();
  });

  it('cannot switch into a company the user does not belong to', async () => {
    await a.as('post', '/api/v1/auth/switch-tenant').send({ tenantId: b.tenantId }).expect(400);
  });

  it('/auth/me only lists the user’s own companies', async () => {
    const me = await a.as('get', '/api/v1/auth/me').expect(200);
    expect(me.body.memberships.map((m: { tenantId: string }) => m.tenantId)).toEqual([a.tenantId]);
    expect(me.body.permissions).toContain('roles.manage');
  });

  it('refresh requires the CSRF header and rotates the cookie', async () => {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/auth/login').send({ email: a.email, password: a.password }).expect(200);
    await agent.post('/api/v1/auth/refresh').expect(403);
    const res = await agent.post('/api/v1/auth/refresh').set('X-Splec-CSRF', '1').expect(200);
    expect(res.body.accessToken).toBeTruthy();
  });

  it('reusing a rotated refresh token outside the grace window revokes the session family', async () => {
    const server = app.getHttpServer();
    const login = await request(server).post('/api/v1/auth/login').send({ email: a.email, password: a.password }).expect(200);
    const cookie = login.headers['set-cookie'] as unknown as string[];
    await request(server).post('/api/v1/auth/refresh').set('Cookie', cookie).set('X-Splec-CSRF', '1').expect(200);
    const prisma = app.get(PrismaService);
    await prisma.userSession.updateMany({ where: { revokedReason: 'rotated', revokedAt: { gt: new Date(Date.now() - 60_000) } }, data: { revokedAt: new Date(Date.now() - 120_000) } });
    await request(server).post('/api/v1/auth/refresh').set('Cookie', cookie).set('X-Splec-CSRF', '1').expect(401);
  });

  it('locks the account after repeated failed logins', async () => {
    const c = await registerCompany(app);
    const server = app.getHttpServer();
    for (let i = 0; i < 5; i++) {
      await request(server).post('/api/v1/auth/login').send({ email: c.email, password: 'Wrong-password-1' }).expect(401);
    }
    const res = await request(server).post('/api/v1/auth/login').send({ email: c.email, password: c.password }).expect(429);
    expect(res.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('rejects requests without a token and with a forged token', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', 'Bearer forged.token.value').expect(401);
  });

  it('offboarding: deleting a company cascades to all of its data and nothing else', async () => {
    const victim = await registerCompany(app, 'Offboard Me');
    const db = app.get(Db);
    await db.tenant(
      async (tx) => {
        const stage = await tx.pipelineStage.findFirstOrThrow({ where: { tenantId: victim.tenantId } });
        const client = await tx.client.create({ data: { tenantId: victim.tenantId, name: 'Doomed client' } });
        await tx.lead.create({ data: { tenantId: victim.tenantId, title: 'L', contactName: 'C', stageId: stage.id } });
        await tx.invoice.create({
          data: { tenantId: victim.tenantId, number: 'DRAFT-X', clientId: client.id, issueDate: new Date(), dueDate: new Date() },
        });
      },
      { tenantId: victim.tenantId },
    );
    await db.system('test: tenant offboarding', (tx) => tx.tenant.delete({ where: { id: victim.tenantId } }));
    const leftovers = await db.system('test: verify offboarding', async (tx) => ({
      roles: await tx.role.count({ where: { tenantId: victim.tenantId } }),
      memberships: await tx.membership.count({ where: { tenantId: victim.tenantId } }),
      invoices: await tx.invoice.count({ where: { tenantId: victim.tenantId } }),
      leads: await tx.lead.count({ where: { tenantId: victim.tenantId } }),
      otherTenantRoles: await tx.role.count({ where: { tenantId: a.tenantId } }),
    }));
    expect(leftovers).toEqual({ roles: 0, memberships: 0, invoices: 0, leads: 0, otherTenantRoles: 8 });
  });
});
