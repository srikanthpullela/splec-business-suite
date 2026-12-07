import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';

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
