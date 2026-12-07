import type { NestExpressApplication } from '@nestjs/platform-express';
import { authenticator } from 'otplib';
import request from 'supertest';
import { MailService, type MailMessage } from '../src/core/mail/mail.service';
import { createTestApp, registerCompany, PASSWORD } from './helpers';

describe('Auth flows (e2e)', () => {
  let app: NestExpressApplication;
  const sent: MailMessage[] = [];
  const tokenFrom = (msg: MailMessage | undefined) => new URL(msg!.action!.url).searchParams.get('token')!;
  const lastMailTo = (email: string, subject: RegExp) => [...sent].reverse().find((m) => m.to === email && subject.test(m.subject));

  beforeAll(async () => {
    app = await createTestApp();
    jest.spyOn(app.get(MailService), 'send').mockImplementation(async (msg) => {
      sent.push(msg);
    });
  });

  afterAll(async () => app.close());

  it('verifies email with a single-use link', async () => {
    const c = await registerCompany(app);
    const token = tokenFrom(lastMailTo(c.email, /Verify your email/));
    expect((await c.as('get', '/api/v1/auth/me')).body.user.emailVerified).toBe(false);
    await request(app.getHttpServer()).post('/api/v1/auth/verify-email').send({ token }).expect(204);
    expect((await c.as('get', '/api/v1/auth/me')).body.user.emailVerified).toBe(true);
    await request(app.getHttpServer()).post('/api/v1/auth/verify-email').send({ token }).expect(400);
  });

  it('resets a forgotten password and revokes existing sessions', async () => {
    const c = await registerCompany(app);
    const server = app.getHttpServer();
    const agent = request.agent(server);
    await agent.post('/api/v1/auth/login').send({ email: c.email, password: PASSWORD }).expect(200);

    await request(server).post('/api/v1/auth/forgot-password').send({ email: c.email }).expect(202);
    await request(server).post('/api/v1/auth/forgot-password').send({ email: 'nobody@example.com' }).expect(202);
    const token = tokenFrom(lastMailTo(c.email, /Reset your/));

    await request(server).post('/api/v1/auth/reset-password').send({ token, password: 'weak' }).expect(400);
    await request(server).post('/api/v1/auth/reset-password').send({ token, password: 'N3w-Passw0rd-Strong' }).expect(204);
    await request(server).post('/api/v1/auth/reset-password').send({ token, password: 'Another-Passw0rd1' }).expect(400);

    await agent.post('/api/v1/auth/refresh').set('X-Splec-CSRF', '1').expect(401);
    await request(server).post('/api/v1/auth/login').send({ email: c.email, password: PASSWORD }).expect(401);
    await request(server).post('/api/v1/auth/login').send({ email: c.email, password: 'N3w-Passw0rd-Strong' }).expect(200);
  });

  it('enforces TOTP two-factor authentication at login', async () => {
    const c = await registerCompany(app);
    const server = app.getHttpServer();
    const setup = await c.as('post', '/api/v1/auth/mfa/setup').expect(200);
    expect(setup.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    await c.as('post', '/api/v1/auth/mfa/enable').send({ code: '000000' }).expect(400);
    await c.as('post', '/api/v1/auth/mfa/enable').send({ code: authenticator.generate(setup.body.secret) }).expect(204);

    const login = await request(server).post('/api/v1/auth/login').send({ email: c.email, password: PASSWORD }).expect(200);
    expect(login.body).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
    expect(login.headers['set-cookie']).toBeUndefined();

    await request(server).post('/api/v1/auth/mfa/login').send({ mfaToken: login.body.mfaToken, code: '123456' }).expect(401);
    const ok = await request(server)
      .post('/api/v1/auth/mfa/login')
      .send({ mfaToken: login.body.mfaToken, code: authenticator.generate(setup.body.secret) })
      .expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect((await c.as('get', '/api/v1/auth/me')).body.user.mfaEnabled).toBe(true);
  });

  it('changes password with the current password only', async () => {
    const c = await registerCompany(app);
    await c.as('post', '/api/v1/auth/change-password').send({ currentPassword: 'wrong', newPassword: 'Changed-Passw0rd1' }).expect(400);
    await c.as('post', '/api/v1/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'Changed-Passw0rd1' }).expect(204);
    await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: c.email, password: 'Changed-Passw0rd1' }).expect(200);
  });

  it('creates an additional company and switches into it with fresh permissions', async () => {
    const c = await registerCompany(app);
    const created = await c.as('post', '/api/v1/companies').send({ name: 'Second Co', businessType: 'CONSULTING' }).expect(201);
    const switched = await c.as('post', '/api/v1/auth/switch-tenant').send({ tenantId: created.body.tenantId }).expect(200);
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${switched.body.accessToken}`)
      .expect(200);
    expect(me.body.tenant.id).toBe(created.body.tenantId);
    expect(me.body.tenant.isDemo).toBe(false);
    expect(me.body.memberships).toHaveLength(2);
    expect(me.body.membership.isOwner).toBe(true);
  });

  it('exposes public config and keeps demo login disabled unless configured', async () => {
    const server = app.getHttpServer();
    const cfg = await request(server).get('/api/v1/auth/config').expect(200);
    expect(cfg.body).toEqual({ demoLoginEnabled: false, registrationEnabled: true, emailEnabled: false });
    const res = await request(server).post('/api/v1/auth/demo-login').expect(400);
    expect(res.body.code).toBe('DEMO_DISABLED');
  });

  it('rejects duplicate registrations and never leaks secrets in /auth/me', async () => {
    const c = await registerCompany(app);
    const dup = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ company: { name: 'Dup Co', businessType: 'OTHER' }, owner: { firstName: 'A', lastName: 'B', email: c.email, password: PASSWORD }, acceptTerms: true })
      .expect(409);
    expect(dup.body.code).toBe('EMAIL_TAKEN');
    const me = await c.as('get', '/api/v1/auth/me').expect(200);
    const json = JSON.stringify(me.body);
    expect(json).not.toMatch(/passwordHash|mfaSecret|refreshToken/i);
  });
});
