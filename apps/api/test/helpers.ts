import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { PrismaService } from '../src/core/db/prisma.service';

export type Agent = ReturnType<typeof request>;

export async function createTestApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  return app;
}

export interface TestCompany {
  token: string;
  email: string;
  password: string;
  tenantId: string;
  membershipId: string;
  /** supertest helper with the owner's bearer token. */
  as: (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) => request.Test;
}

export const PASSWORD = 'Str0ngPassw0rd!';

/** Registers a brand-new company + owner and returns an authenticated helper. */
export async function registerCompany(app: NestExpressApplication, name = `Co ${randomUUID().slice(0, 8)}`): Promise<TestCompany> {
  const email = `owner+${randomUUID().slice(0, 12)}@example.com`;
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send({ company: { name, businessType: 'SOFTWARE_DEVELOPMENT' }, owner: { firstName: 'Test', lastName: 'Owner', email, password: PASSWORD }, acceptTerms: true })
    .expect(201);
  return companyFromToken(app, res.body.accessToken, email, PASSWORD);
}

export async function companyFromToken(app: NestExpressApplication, token: string, email: string, password: string): Promise<TestCompany> {
  const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
  const server = app.getHttpServer();
  return {
    token,
    email,
    password,
    tenantId: me.body.tenant.id,
    membershipId: me.body.membership.id,
    as: (method, url) => request(server)[method](url).set('Authorization', `Bearer ${token}`),
  };
}

/** Adds an active member with the given role (`employee`, `admin` or a custom role key) and signs them in. */
export async function addMember(app: NestExpressApplication, company: TestCompany, roleKey: string): Promise<TestCompany> {
  const email = `${roleKey}+${randomUUID().slice(0, 12)}@example.com`;
  const passwordHash = await app.get(PasswordService).hash(PASSWORD);
  const user = await app.get(PrismaService).user.create({ data: { email, passwordHash, firstName: 'Team', lastName: roleKey, emailVerifiedAt: new Date() } });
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
