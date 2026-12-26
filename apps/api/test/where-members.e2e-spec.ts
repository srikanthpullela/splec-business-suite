import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { Db } from '../src/core/db/db.service';
import { addMember, createTestApp, registerCompany, type TestCompany } from './helpers';

const projectRef = 'abcdefghijklmnopqrst';
const metricsSecret = 'a'.repeat(64);
const membersSecret = 'b'.repeat(64);
const memberId = '018f47a2-1234-7123-8123-123456789abc';
const sampleMembers = {
  version: 1,
  generated_at: '2026-12-26T12:00:00.000Z',
  members: [{ id: memberId, display_name: 'Example', sign_in_methods: ['google'], last_sign_in_at: null, current_activity: 'recently_active' }],
  next_cursor: null,
};

describe('WHERE members (local e2e)', () => {
  let app: NestExpressApplication;
  let owner: TestCompany;
  let other: TestCompany;
  let admin: TestCompany;
  let fetchMock: jest.SpyInstance;

  beforeAll(async () => {
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      if (url.origin !== `https://${projectRef}.supabase.co`) throw new Error('Unexpected upstream');
      if (url.pathname === '/functions/v1/where-metrics' && headers.get('x-where-metrics-secret') === metricsSecret) {
        return new Response(JSON.stringify({ version: 1, generated_at: sampleMembers.generated_at, profiles: 1, active_trips: 0, active_trip_memberships: 0, active_trip_members: 0 }));
      }
      if (url.pathname === '/functions/v1/where-members' && headers.get('x-where-members-secret') === membersSecret) {
        return new Response(JSON.stringify(sampleMembers));
      }
      return new Response(null, { status: 403 });
    });
    app = await createTestApp();
    [owner, other] = await Promise.all([registerCompany(app), registerCompany(app)]);
    admin = await addMember(app, owner, 'admin');
  });

  afterAll(async () => {
    fetchMock?.mockRestore();
    await app?.close();
  });

  it('requires an owner, keeps data tenant-scoped, and stores only encrypted credentials and anonymous audit events', async () => {
    const url = '/api/v1/integrations/where/members';
    await request(app.getHttpServer()).post(`${url}/page`).send({}).expect(401).expect('Cache-Control', 'no-store');
    await owner.as('post', '/api/v1/integrations/where/connect').set('Origin', 'https://example.test').send({ projectRef, secret: metricsSecret }).expect(403).expect('Cache-Control', 'no-store');
    await owner.as('post', '/api/v1/integrations/where/connect').send({ projectRef, secret: metricsSecret }).expect(200);
    await owner.as('put', `${url}/configuration`).set('Sec-Fetch-Site', 'same-origin').send({ secret: membersSecret }).expect(403).expect('Cache-Control', 'no-store');
    await owner.as('put', `${url}/configuration`).send({ secret: metricsSecret }).expect(400).expect('Cache-Control', 'no-store');
    await owner.as('put', `${url}/configuration`).send({ secret: membersSecret }).expect(200).expect('Cache-Control', 'no-store');
    const page = await owner.as('post', `${url}/page`).send({}).expect(200).expect('Cache-Control', 'no-store');
    expect(page.body).toEqual(sampleMembers);
    await owner.as('post', `${url}/page`).send({ after: 'bad' }).expect(400).expect('Cache-Control', 'no-store');
    await admin.as('post', `${url}/page`).send({}).expect(403).expect('Cache-Control', 'no-store');
    await admin.as('put', `${url}/configuration`).send({ secret: membersSecret }).expect(403).expect('Cache-Control', 'no-store');
    await other.as('post', `${url}/page`).send({}).expect(400).expect('Cache-Control', 'no-store');

    await app.get(Db).tenant(async (tx) => {
      const connection = await tx.integrationConnection.findFirstOrThrow({ where: { tenantId: owner.tenantId, provider: 'where' } });
      expect(connection.credentialsEnc).toBeTruthy();
      expect(connection.credentialsEnc).not.toContain(membersSecret);
      const events = await tx.auditLog.findMany({ where: { tenantId: owner.tenantId, action: { in: ['where.members_configured', 'where.members_viewed'] } } });
      expect(events.map((event) => event.action).sort()).toEqual(['where.members_configured', 'where.members_viewed']);
      for (const event of events) {
        expect(event).toMatchObject({ actorUserId: null, actorName: null, ip: null, userAgent: null, requestId: null });
        expect(JSON.stringify(event)).not.toContain(memberId);
        expect(JSON.stringify(event)).not.toContain(membersSecret);
      }
    }, { tenantId: owner.tenantId });
  });

  it('provisions through the terminal client against the real local API', async () => {
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    const moduleUrl = pathToFileURL(path.resolve(__dirname, '../../../scripts/where-provision.mjs')).href;
    const answers = [`http://127.0.0.1:${address.port}`, 'TRUST', owner.email, '1', 'members', 'CONFIRM'];
    const secrets = [owner.password, membersSecret];
    const program = `
      import { provision } from ${JSON.stringify(moduleUrl)};
      const answers = ${JSON.stringify(answers)};
      const secrets = ${JSON.stringify(secrets)};
      await provision({
        ask: async () => answers.shift(),
        secret: async () => secrets.shift(),
        write: (text) => process.stdout.write(text),
      });
    `;
    const output = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module'], { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (data: Buffer) => { stdout += data.toString(); });
      child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(program);
    });
    expect(output).toMatchObject({ code: 0, stderr: '' });
    expect(output.stdout).toContain('WHERE configuration saved.');
    expect(output.stdout).not.toContain(owner.password);
    expect(output.stdout).not.toContain(membersSecret);
  });
});
