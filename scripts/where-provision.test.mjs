import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { provision, readHidden } from './where-provision.mjs';

const memberSecret = 'b'.repeat(64);
const metricsSecret = 'a'.repeat(64);

function prompts(answers, secrets) {
  let output = '';
  return {
    ask: async () => { assert.ok(answers.length); return answers.shift(); },
    secret: async () => { assert.ok(secrets.length); return secrets.shift(); },
    write: (text) => { output += text; },
    output: () => output,
  };
}

test('provisions members over a local API using MFA, explicit company selection, and session revocation', async (t) => {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString();
    calls.push({ path: req.url, headers: req.headers, body: text ? JSON.parse(text) : null });
    const response = (body, cookie) => {
      res.writeHead(200, { 'content-type': 'application/json', ...(cookie ? { 'set-cookie': 'splec_rt=refresh; HttpOnly; Path=/api/v1/auth' } : {}) });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/api/v1/auth/login') return response({ mfaRequired: true, mfaToken: 'mfa-token' });
    if (req.url === '/api/v1/auth/mfa/login') return response({ accessToken: 'first-token' }, true);
    if (req.url === '/api/v1/auth/switch-tenant') return response({ accessToken: 'owner-token' });
    if (req.url === '/api/v1/auth/me') {
      return response({
        tenant: { id: req.headers.authorization === 'Bearer owner-token' ? 'company-b' : 'company-a' },
        membership: { isOwner: true }, permissions: ['integrations.manage'],
        memberships: [{ tenantId: 'company-a', tenantName: 'First', status: 'ACTIVE' }, { tenantId: 'company-b', tenantName: 'Second', status: 'ACTIVE' }],
      });
    }
    if (req.url === '/api/v1/integrations/where/members/configuration') return response({ configured: true });
    if (req.url === '/api/v1/auth/logout') { res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const io = prompts([`http://127.0.0.1:${server.address().port}`, 'TRUST', 'owner@example.test', '2', 'members', 'CONFIRM'], ['test-password', '123456', memberSecret]);
  await provision(io);
  assert.deepEqual(calls.map((item) => item.path), [
    '/api/v1/auth/login', '/api/v1/auth/mfa/login', '/api/v1/auth/me', '/api/v1/auth/switch-tenant',
    '/api/v1/auth/me', '/api/v1/integrations/where/members/configuration', '/api/v1/auth/logout',
  ]);
  assert.deepEqual(calls[5].body, { secret: memberSecret });
  assert.equal(calls[5].headers.authorization, 'Bearer owner-token');
  assert.equal(calls[6].headers.cookie, 'splec_rt=refresh');
  assert.equal(calls[6].headers['x-splec-csrf'], '1');
  for (const sensitive of [memberSecret, 'test-password', '123456', 'owner-token', 'refresh']) assert.ok(!io.output().includes(sensitive));
});

test('provisions aggregate credentials without revealing them in output', async () => {
  const calls = [];
  const request = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('/auth/login')) return new Response(JSON.stringify({ accessToken: 'token' }), { headers: { 'set-cookie': 'splec_rt=refresh; Path=/api/v1/auth' } });
    if (url.endsWith('/auth/me')) return new Response(JSON.stringify({ tenant: { id: 'a' }, membership: { isOwner: true }, permissions: ['integrations.manage'], memberships: [{ tenantId: 'a', tenantName: 'Company', status: 'ACTIVE' }] }));
    if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
    return new Response('{}');
  };
  const io = prompts(['https://example.test', 'TRUST', 'owner@example.test', '1', 'metrics', 'abcdefghijklmnopqrst', 'CONFIRM'], ['password', metricsSecret]);
  await provision({ ...io, request });
  const action = calls.find((item) => item.url.endsWith('/integrations/where/connect'));
  assert.deepEqual(JSON.parse(action.opts.body), { projectRef: 'abcdefghijklmnopqrst', secret: metricsSecret });
  assert.equal(action.opts.redirect, 'error');
  assert.ok(!io.output().includes(metricsSecret));
});

test('refuses non-owner access and revokes the login before prompting for an integration secret', async () => {
  const paths = [];
  const request = async (url) => {
    paths.push(url);
    if (url.endsWith('/auth/login')) return new Response(JSON.stringify({ accessToken: 'token' }), { headers: { 'set-cookie': 'splec_rt=refresh' } });
    if (url.endsWith('/auth/me')) return new Response(JSON.stringify({ tenant: { id: 'a' }, membership: { isOwner: false }, permissions: ['integrations.manage'], memberships: [{ tenantId: 'a', tenantName: 'Company', status: 'ACTIVE' }] }));
    if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
    throw new Error('Unexpected request');
  };
  const io = prompts(['https://example.test', 'TRUST', 'owner@example.test', '1'], ['password']);
  await assert.rejects(provision({ ...io, request }), /requires an active owner/);
  assert.equal(paths.length, 3);
  assert.ok(paths[2].endsWith('/auth/logout'));
});

test('rejects unsafe origins and unconfirmed servers before requesting credentials', async () => {
  for (const origin of ['http://example.test', 'https://user:pass@example.test', 'https://example.test/path']) {
    const io = prompts([origin], []);
    await assert.rejects(provision({ ...io, request: () => { throw new Error('Unexpected request'); } }));
  }
  const io = prompts(['https://example.test', 'NO'], []);
  await assert.rejects(provision({ ...io, request: () => { throw new Error('Unexpected request'); } }), /cancelled/);
  const original = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  try {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    await assert.rejects(provision({ ...prompts(['https://example.test'], []), request: () => { throw new Error('Unexpected request'); } }), /verification must be enabled/);
  } finally {
    if (original === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = original;
  }
});

test('hidden terminal input does not echo and restores terminal mode on success or cancellation', async () => {
  class Input extends EventEmitter {
    isRaw = false;
    setEncoding() {}
    setRawMode(value) { this.isRaw = value; }
    resume() {}
    pause() {}
  }
  const input = new Input();
  let output = '';
  const destination = { write: (text) => { if (text === 'Secret: ') assert.equal(input.isRaw, true); output += text; } };
  const pending = readHidden(input, destination, 'Secret: ');
  assert.equal(input.isRaw, true);
  input.emit('data', 'password\r');
  assert.equal(await pending, 'password');
  assert.equal(input.isRaw, false);
  assert.equal(output, 'Secret: \n');
  const cancelled = readHidden(input, destination, 'Again: ');
  input.emit('data', '\u0003');
  await assert.rejects(cancelled, /cancelled/);
  assert.equal(input.isRaw, false);
  assert.ok(!output.includes('password'));
});

test('reports failed session revocation even after the configuration succeeds', async () => {
  const request = async (url) => {
    if (url.endsWith('/auth/login')) return new Response(JSON.stringify({ accessToken: 'token' }), { headers: { 'set-cookie': 'splec_rt=refresh' } });
    if (url.endsWith('/auth/me')) return new Response(JSON.stringify({ tenant: { id: 'a' }, membership: { isOwner: true }, permissions: ['integrations.manage'], memberships: [{ tenantId: 'a', tenantName: 'Company', status: 'ACTIVE' }] }));
    if (url.endsWith('/auth/logout')) return new Response(null, { status: 503 });
    return new Response('{}');
  };
  const io = prompts(['https://example.test', 'TRUST', 'owner@example.test', '1', 'members', 'CONFIRM'], ['password', memberSecret]);
  await assert.rejects(provision({ ...io, request }), /Configuration succeeded, but the temporary session could not be revoked/);
  assert.ok(!io.output().includes(memberSecret));
});

test('refuses noninteractive use', () => {
  const result = spawnSync(process.execPath, ['scripts/where-provision.mjs'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /interactive terminal/);
});
