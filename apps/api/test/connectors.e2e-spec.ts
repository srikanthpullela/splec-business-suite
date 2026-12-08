import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createHmac, randomUUID } from 'node:crypto';
import { PasswordService } from '../src/core/auth/password.service';
import { Db } from '../src/core/db/db.service';
import { JiraService } from '../src/modules/connectors/jira/jira.service';
import { PASSWORD, companyFromToken, createTestApp, registerCompany, type TestCompany } from './helpers';

// External HTTP (GitHub + Atlassian) is mocked by routing `global.fetch` by method + URL.
// supertest talks to the app over node:http, so it is unaffected.

type MockReq = { url: URL; method: string; headers: Headers; body: Record<string, any> | undefined };
type MockHandler = (req: MockReq) => Response | Promise<Response>;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const routes: { method: string; match: (u: URL) => boolean; handler: MockHandler }[] = [];
const calls: MockReq[] = [];

/** Registers a mock (newest registration wins). `match` is an exact origin+path, a RegExp on the full URL or a predicate. */
function on(method: string, match: string | RegExp | ((u: URL) => boolean), handler: MockHandler | Response | object) {
  const fn = typeof match === 'string' ? (u: URL) => `${u.origin}${u.pathname}` === match : match instanceof RegExp ? (u: URL) => match.test(u.href) : match;
  const respond: MockHandler =
    typeof handler === 'function' ? (handler as MockHandler) : handler instanceof Response ? () => handler.clone() : () => json(handler);
  routes.unshift({ method, match: fn, handler: respond });
}

async function mockFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const method = (init?.method ?? 'GET').toUpperCase();
  const req: MockReq = { url, method, headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
  calls.push(req);
  const route = routes.find((r) => r.method === method && r.match(url));
  return route ? route.handler(req) : json({ message: `Unmocked ${method} ${url.href}` }, 501);
}

const callsTo = (method: string, pathRe: RegExp) => calls.filter((c) => c.method === method && pathRe.test(c.url.pathname));

// ── GitHub fixtures ──
const GH = 'https://api.github.com';
const GH_TOKEN = `github_pat_${'A1'.repeat(40)}`;
const GH_TOKEN_2 = `github_pat_${'B2'.repeat(40)}`;
const repo = (name: string, extra: Record<string, unknown> = {}) => ({
  id: name.length,
  name,
  full_name: `acme/${name}`,
  private: true,
  default_branch: 'main',
  html_url: `https://github.com/acme/${name}`,
  ...extra,
});
const sha = (n: number) => n.toString(16).padStart(40, 'c');
const sign = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

// ── Jira fixtures ──
const SITE = 'https://acme.atlassian.net';
const JIRA_EMAIL = 'pm@acme.test';
const JIRA_TOKEN = `ATATT3xFfGF0${'t'.repeat(60)}`;
const basic = (email: string, token: string) => `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
const adf = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

type IssueSpec = {
  summary: string;
  type: string;
  status: [string, string];
  priority?: string;
  assigneeEmail?: string;
  duedate?: string | null;
  labels?: string[];
  parent?: { id: string; key: string; type: string };
  description?: unknown;
};
const issue = (id: string, key: string, s: IssueSpec) => ({
  id,
  key,
  fields: {
    summary: s.summary,
    description: s.description ?? null,
    issuetype: { name: s.type },
    status: { name: s.status[0], statusCategory: { key: s.status[1] } },
    priority: s.priority ? { name: s.priority } : null,
    assignee: s.assigneeEmail ? { emailAddress: s.assigneeEmail, displayName: 'Someone' } : null,
    duedate: s.duedate ?? null,
    labels: s.labels ?? [],
    parent: s.parent ? { id: s.parent.id, key: s.parent.key, fields: { issuetype: { name: s.parent.type } } } : undefined,
    created: `2026-11-0${id.slice(-1)}T10:00:00.000+0000`,
    updated: '2026-12-01T10:00:00.000+0000',
    resolutiondate: s.status[1] === 'done' ? '2026-12-02T10:00:00.000+0000' : null,
  },
});

describe('Connectors: GitHub & Jira Cloud (e2e)', () => {
  let app: NestExpressApplication;
  let a: TestCompany;
  let b: TestCompany;
  let employee: TestCompany;
  let fetchSpy: jest.SpyInstance;

  let web: { id: string; code: string };
  let bWeb: { id: string; code: string };
  const t: Record<string, { id: string; key: string }> = {};
  let bTask: { id: string; key: string };
  let ghConnectionId = '';
  let webLinkId = '';
  let webHookSecret = '';
  let apiLinkId = '';
  let apiSecret = '';
  let jiraConnectionId = '';
  let jiraProjectId = '';

  const server = () => app.getHttpServer();
  const db = () => app.get(Db);

  async function addEmployee(co: TestCompany): Promise<TestCompany> {
    const email = `emp+${randomUUID().slice(0, 12)}@example.com`;
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);
    await db().tenant(
      async (tx) => {
        const role = await tx.role.findFirstOrThrow({ where: { tenantId: co.tenantId, key: 'employee' } });
        const user = await tx.user.create({ data: { email, firstName: 'Emma', lastName: 'Employee', passwordHash, emailVerifiedAt: new Date() } });
        await tx.membership.create({ data: { tenantId: co.tenantId, userId: user.id, roleId: role.id } });
      },
      { tenantId: co.tenantId },
    );
    const login = await request(server()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return companyFromToken(app, login.body.accessToken, email, PASSWORD);
  }

  function deliver(linkId: string, event: string, payload: unknown, opts: { secret: string; delivery?: string; signature?: string }) {
    const body = JSON.stringify(payload);
    return request(server())
      .post(`/api/v1/webhooks/github/${linkId}`)
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', event)
      .set('X-GitHub-Delivery', opts.delivery ?? randomUUID())
      .set('X-Hub-Signature-256', opts.signature ?? sign(opts.secret, body))
      .send(body);
  }

  const push = (commits: { id: string; message: string }[], ref = 'refs/heads/main') => ({
    ref,
    repository: { full_name: 'acme/web' },
    commits: commits.map((c) => ({
      id: c.id,
      message: c.message,
      timestamp: '2026-12-07T10:00:00+05:30',
      url: `https://github.com/acme/web/commit/${c.id}`,
      author: { name: 'Dev One', email: 'dev@acme.test', username: 'devone' },
      distinct: true,
    })),
  });

  const pr = (action: string, extra: Record<string, unknown> = {}) => ({
    action,
    number: 7,
    pull_request: {
      number: 7,
      title: 'Login page',
      body: 'Implements WEB-1',
      html_url: 'https://github.com/acme/web/pull/7',
      state: 'open',
      merged: false,
      merged_at: null,
      draft: false,
      head: { ref: 'feature/web-2-form' },
      base: { ref: 'main' },
      user: { login: 'devone' },
      created_at: '2026-12-07T05:00:00Z',
      updated_at: '2026-12-07T05:00:00Z',
      ...extra,
    },
    repository: { full_name: 'acme/web' },
  });

  const run = (action: string, id: number, extra: Record<string, unknown> = {}) => ({
    action,
    workflow: { name: 'CI' },
    workflow_run: {
      id,
      name: 'CI',
      run_number: id % 100,
      run_attempt: 1,
      status: action === 'completed' ? 'completed' : action,
      conclusion: action === 'completed' ? 'success' : null,
      head_branch: 'main',
      head_sha: sha(1),
      event: 'push',
      html_url: `https://github.com/acme/web/actions/runs/${id}`,
      run_started_at: '2026-12-07T05:00:00Z',
      created_at: '2026-12-07T05:00:00Z',
      updated_at: '2026-12-07T05:03:00Z',
      actor: { login: 'devone' },
      ...extra,
    },
  });

  const devLinks = (co: TestCompany, taskId: string) => co.as('get', `/api/v1/tasks/${taskId}/external-links`);

  // Jira issue fixtures (mutable per test) and the search mock's state.
  let webjIssues: ReturnType<typeof issue>[] = [];
  let opsIssues: ReturnType<typeof issue>[] = [];
  const bigIssues = ['40001', '40002', '40003', '40004', '40005'].map((id, i) => issue(id, `BIG-${i + 1}`, { summary: `Big issue ${i + 1}`, type: 'Task', status: ['To Do', 'new'] }));
  let throttleSearches = 0;
  let failSearches = false;
  const jqlSeen: string[] = [];

  beforeAll(async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(mockFetch as typeof fetch);
    app = await createTestApp();
    [a, b] = await Promise.all([registerCompany(app), registerCompany(app)]);
    employee = await addEmployee(a);

    web = (await a.as('post', '/api/v1/projects').send({ name: 'Website', code: 'WEB' }).expect(201)).body;
    await a.as('post', `/api/v1/projects/${web.id}/members`).send({ membershipId: employee.membershipId }).expect(201);
    for (const [i, title] of ['Login page', 'Signup form', 'Footer links'].entries()) {
      const body: Record<string, unknown> = { projectId: web.id, title };
      if (i === 0) body.assigneeId = employee.membershipId;
      const task = (await a.as('post', '/api/v1/tasks').send(body).expect(201)).body;
      t[task.key] = { id: task.id, key: task.key };
    }
    expect(Object.keys(t)).toEqual(['WEB-1', 'WEB-2', 'WEB-3']);
    bWeb = (await b.as('post', '/api/v1/projects').send({ name: 'B Website', code: 'WEB' }).expect(201)).body;
    const bt = (await b.as('post', '/api/v1/tasks').send({ projectId: bWeb.id, title: 'B login' }).expect(201)).body;
    bTask = { id: bt.id, key: bt.key };

    // GitHub
    on('GET', `${GH}/user`, ({ headers }) =>
      [GH_TOKEN, GH_TOKEN_2].some((tok) => headers.get('authorization') === `Bearer ${tok}`)
        ? json({ id: 42, login: 'octo', avatar_url: 'https://avatars.githubusercontent.com/u/42' })
        : json({ message: 'Bad credentials' }, 401),
    );
    on('GET', `${GH}/user/repos`, json([repo('web'), repo('api', { private: false }), repo('old', { archived: true })]));
    on('GET', `${GH}/repos/acme/web`, json(repo('web')));
    on('GET', `${GH}/repos/acme/api`, json(repo('api')));
    on('GET', `${GH}/repos/acme/nope`, json({ message: 'Not Found' }, 404));
    on('POST', `${GH}/repos/acme/web/hooks`, json({ id: 101, active: true }, 201));
    on('POST', `${GH}/repos/acme/api/hooks`, () =>
      json({ message: 'Validation Failed', errors: [{ resource: 'Hook', code: 'custom', message: "url is not supported because it isn't reachable over the public Internet (localhost)" }] }, 422),
    );

    // Jira
    on('GET', `${SITE}/rest/api/3/myself`, ({ headers }) =>
      headers.get('authorization') === basic(JIRA_EMAIL, JIRA_TOKEN)
        ? json({ accountId: 'acc-1', displayName: 'Priya PM', emailAddress: JIRA_EMAIL, timeZone: 'Asia/Kolkata' })
        : json({ errorMessages: ['Client must be authenticated to access this resource.'] }, 401),
    );
    on('GET', `${SITE}/rest/api/3/project/search`, json({ values: [{ id: '10000', key: 'WEBJ', name: 'Web Jira', projectTypeKey: 'software' }, { id: '10001', key: 'OPS', name: 'Ops' }], isLast: true }));
    on('GET', (u) => u.origin === SITE && /^\/rest\/api\/3\/project\/(WEBJ|10000)$/.test(u.pathname), json({ id: '10000', key: 'WEBJ', name: 'Web Jira' }));
    on('GET', (u) => u.origin === SITE && /^\/rest\/api\/3\/project\/(OPS|10001)$/.test(u.pathname), json({ id: '10001', key: 'OPS', name: 'Ops' }));
    on('GET', (u) => u.origin === SITE && /^\/rest\/api\/3\/project\/(BIG|10002)$/.test(u.pathname), json({ id: '10002', key: 'BIG', name: 'Big backlog' }));
    on('GET', `${SITE}/rest/api/3/search/jql`, ({ url }) => {
      if (throttleSearches > 0) {
        throttleSearches--;
        return new Response('Too many requests', { status: 429, headers: { 'Retry-After': '0' } });
      }
      if (failSearches) return json({ errorMessages: ['Internal server error'] }, 500);
      const jql = url.searchParams.get('jql') ?? '';
      jqlSeen.push(jql);
      let list = /project = 10001/.test(jql) ? opsIssues : /project = 10002/.test(jql) ? bigIssues : webjIssues;
      // `created >= "yyyy/MM/dd HH:mm"` is in the Jira user's zone (Asia/Kolkata, UTC+5:30 for the mocked account).
      const created = /created >= "(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})"/.exec(jql);
      if (created) {
        const from = Date.UTC(+created[1]!, +created[2]! - 1, +created[3]!, +created[4]!, +created[5]!) - 330 * 60_000;
        list = list.filter((i) => Date.parse(i.fields.created) >= from);
      }
      const offset = Number(url.searchParams.get('nextPageToken') ?? 0);
      const size = Math.min(Number(url.searchParams.get('maxResults') ?? 100), 2);
      const next = offset + size < list.length ? String(offset + size) : undefined;
      return json({ issues: list.slice(offset, offset + size), nextPageToken: next, isLast: !next });
    });
  });

  afterAll(async () => {
    fetchSpy?.mockRestore();
    await app?.close();
  });

  describe('GitHub', () => {
    it('validates the token with GitHub, never stores or returns it in clear text, one connection per company', async () => {
      await a.as('post', '/api/v1/integrations/github/connect').send({ token: 'short' }).expect(400);
      const bad = await a.as('post', '/api/v1/integrations/github/connect').send({ token: `github_pat_${'Z'.repeat(60)}` }).expect(400);
      expect(bad.body.code).toBe('GITHUB_AUTH_FAILED');
      await a.as('post', '/api/v1/integrations/github/connect').send({ token: GH_TOKEN, password: 'hunter2' }).expect(400);

      const res = await a.as('post', '/api/v1/integrations/github/connect').send({ token: GH_TOKEN }).expect(200);
      expect(res.body).toMatchObject({ provider: 'github', next: 'connected', connection: { provider: 'github', status: 'CONNECTED', displayName: '@octo' } });
      ghConnectionId = res.body.connection.id;
      const userCall = callsTo('GET', /^\/user$/).at(-1)!;
      expect(userCall.headers.get('accept')).toBe('application/vnd.github+json');
      expect(userCall.headers.get('x-github-api-version')).toBe('2022-11-28');

      const status = await a.as('get', '/api/v1/integrations/github/status').expect(200);
      expect(status.body.connection).toMatchObject({ id: ghConnectionId, login: 'octo', avatarUrl: 'https://avatars.githubusercontent.com/u/42', status: 'CONNECTED' });
      const connections = await a.as('get', '/api/v1/integrations/connections').expect(200);
      for (const body of [res.body, status.body, connections.body]) expect(JSON.stringify(body)).not.toContain(GH_TOKEN);
      const row = await db().tenant((tx) => tx.integrationConnection.findUniqueOrThrow({ where: { id: ghConnectionId } }), { tenantId: a.tenantId });
      expect(row.credentialsEnc).toMatch(/^v1:/);
      expect(row.credentialsEnc).not.toContain(GH_TOKEN);

      // Reconnecting replaces the token on the same connection.
      const again = await a.as('post', '/api/v1/integrations/github/connect').send({ token: GH_TOKEN_2 }).expect(200);
      expect(again.body.connection.id).toBe(ghConnectionId);
      const count = await db().tenant((tx) => tx.integrationConnection.count({ where: { tenantId: a.tenantId, provider: 'github' } }), { tenantId: a.tenantId });
      expect(count).toBe(1);
      const catalog = await a.as('get', '/api/v1/integrations/catalog').expect(200);
      expect(catalog.body.find((p: { key: string }) => p.key === 'github')).toMatchObject({ availability: 'beta', connected: true });
    });

    it('lists accessible repositories (archived hidden)', async () => {
      const res = await a.as('get', '/api/v1/integrations/github/repos').expect(200);
      expect(res.body.map((r: { fullName: string }) => r.fullName)).toEqual(['acme/web', 'acme/api']);
      expect(res.body[0]).toMatchObject({ name: 'web', private: true, defaultBranch: 'main', url: 'https://github.com/acme/web', linkedProject: null });
      expect(callsTo('GET', /^\/user\/repos$/).at(-1)!.headers.get('authorization')).toBe(`Bearer ${GH_TOKEN_2}`);
    });

    it('links a repository and creates the signed webhook automatically', async () => {
      const res = await a.as('post', `/api/v1/projects/${web.id}/repositories`).send({ repoFullName: 'acme/web' }).expect(201);
      expect(res.body).toMatchObject({ webhookCreated: true, secret: null, repository: { repoFullName: 'acme/web', project: { id: web.id, code: 'WEB' }, webhookSecretSet: true } });
      webLinkId = res.body.repository.id;
      expect(res.body.webhookUrl).toBe(`http://localhost:5173/api/v1/webhooks/github/${webLinkId}`);
      const hook = callsTo('POST', /^\/repos\/acme\/web\/hooks$/).at(-1)!;
      expect(hook.body).toMatchObject({ name: 'web', active: true, events: ['push', 'pull_request', 'workflow_run'], config: { url: res.body.webhookUrl, content_type: 'json', insecure_ssl: '0' } });
      webHookSecret = hook.body!.config.secret;
      expect(webHookSecret.length).toBeGreaterThanOrEqual(32);
      const stored = await db().tenant((tx) => tx.repositoryLink.findUniqueOrThrow({ where: { id: webLinkId } }), { tenantId: a.tenantId });
      expect(stored.webhookSecretEnc).toMatch(/^v1:/);
      expect(stored.webhookSecretEnc).not.toContain(webHookSecret);

      await a.as('post', `/api/v1/projects/${web.id}/repositories`).send({ repoFullName: 'acme/web' }).expect(409);
      const missing = await a.as('post', `/api/v1/projects/${web.id}/repositories`).send({ repoFullName: 'acme/nope' }).expect(400);
      expect(missing.body.code).toBe('GITHUB_NOT_FOUND');
      await a.as('post', `/api/v1/projects/${web.id}/repositories`).send({ repoFullName: 'not a repo' }).expect(400);
    });

    it('falls back to manual webhook setup (secret shown once) when GitHub refuses the hook', async () => {
      const res = await a.as('post', `/api/v1/projects/${web.id}/repositories`).send({ repoFullName: 'acme/api' }).expect(201);
      expect(res.body.webhookCreated).toBe(false);
      expect(res.body.message).toMatch(/reachable over the public Internet/);
      expect(typeof res.body.secret).toBe('string');
      apiLinkId = res.body.repository.id;
      apiSecret = res.body.secret;
      expect(res.body.webhookUrl).toContain(apiLinkId);

      const list = await a.as('get', `/api/v1/projects/${web.id}/repositories`).expect(200);
      expect(list.body.githubConnected).toBe(true);
      expect(list.body.repositories.map((r: { repoFullName: string }) => r.repoFullName)).toEqual(['acme/api', 'acme/web']);
      expect(JSON.stringify(list.body)).not.toContain(apiSecret);
      const links = await a.as('get', '/api/v1/integrations/github/links').expect(200);
      expect(links.body).toHaveLength(2);
      const repos = await a.as('get', '/api/v1/integrations/github/repos').expect(200);
      expect(repos.body.find((r: { fullName: string }) => r.fullName === 'acme/web').linkedProject).toMatchObject({ id: web.id, code: 'WEB' });

      // The manually configured hook works with the secret that was shown.
      const ping = await deliver(apiLinkId, 'ping', { zen: 'Keep it logically awesome.', hook_id: 1 }, { secret: apiSecret }).expect(200);
      expect(ping.body).toEqual({ ok: true, status: 'PROCESSED' });
    });

    it('links pushed commits to tasks by key, idempotently, with a task activity entry', async () => {
      const delivery = randomUUID();
      const payload = push([
        { id: sha(1), message: 'WEB-1: build the login form\n\nAlso mentions ZZZ-9 and WEB-999' },
        { id: sha(2), message: 'chore: bump deps' },
      ]);
      const res = await deliver(webLinkId, 'push', payload, { secret: webHookSecret, delivery }).expect(200);
      expect(res.body).toEqual({ ok: true, status: 'PROCESSED' });

      const links = await devLinks(a, t['WEB-1']!.id).expect(200);
      expect(links.body.connected).toEqual({ github: true, jira: false });
      expect(links.body.commits).toHaveLength(1);
      expect(links.body.commits[0]).toMatchObject({
        sha: sha(1),
        shortSha: sha(1).slice(0, 7),
        title: 'WEB-1: build the login form',
        author: 'Dev One',
        branch: 'main',
        repo: 'acme/web',
        url: `https://github.com/acme/web/commit/${sha(1)}`,
      });
      const activity = async () => (await a.as('get', `/api/v1/tasks/${t['WEB-1']!.id}/activity`).expect(200)).body.filter((x: { type: string }) => x.type === 'COMMIT_LINKED');
      expect(await activity()).toHaveLength(1);

      // Same delivery again → no-op; the same commit in another push → no duplicate link or activity.
      expect((await deliver(webLinkId, 'push', payload, { secret: webHookSecret, delivery }).expect(200)).body.status).toBe('DUPLICATE');
      await deliver(webLinkId, 'push', push([{ id: sha(1), message: 'WEB-1: build the login form' }], 'refs/heads/release'), { secret: webHookSecret }).expect(200);
      expect((await devLinks(a, t['WEB-1']!.id).expect(200)).body.commits).toHaveLength(1);
      expect(await activity()).toHaveLength(1);
      const all = await db().tenant((tx) => tx.externalLink.count({ where: { tenantId: a.tenantId, provider: 'github', externalType: 'commit' } }), { tenantId: a.tenantId });
      expect(all).toBe(1);
      // Tag pushes are ignored.
      expect((await deliver(webLinkId, 'push', push([{ id: sha(3), message: 'WEB-2 tag' }], 'refs/tags/v1'), { secret: webHookSecret }).expect(200)).body.status).toBe('IGNORED');
    });

    it('rejects bad signatures (401, logged) and unknown links (404)', async () => {
      const res = await deliver(webLinkId, 'push', push([{ id: sha(4), message: 'WEB-2 sneaky' }]), { secret: 'wrong-secret' }).expect(401);
      expect(res.body.code).toBe('INVALID_SIGNATURE');
      await deliver(webLinkId, 'push', push([]), { secret: webHookSecret, signature: '' }).expect(401);
      expect((await devLinks(a, t['WEB-2']!.id).expect(200)).body.commits).toHaveLength(0);
      await deliver(randomUUID(), 'ping', {}, { secret: webHookSecret }).expect(404);
      await deliver('not-a-uuid', 'ping', {}, { secret: webHookSecret }).expect(404);

      const events = await a.as('get', '/api/v1/integrations/github/events?limit=50').expect(200);
      const invalid = events.body.filter((e: { signatureValid: boolean }) => !e.signatureValid);
      expect(invalid.length).toBeGreaterThanOrEqual(1);
      expect(invalid[0]).toMatchObject({ status: 'IGNORED', error: 'Invalid signature', repoFullName: 'acme/web' });
      expect(events.body.find((e: { eventType: string; status: string }) => e.eventType === 'push' && e.status === 'PROCESSED').summary).toMatch(/linked to WEB-1/);
    });

    it('links pull requests by title/body/branch and keeps their state current', async () => {
      await deliver(webLinkId, 'pull_request', pr('opened'), { secret: webHookSecret }).expect(200);
      for (const key of ['WEB-1', 'WEB-2']) {
        const links = await devLinks(a, t[key]!.id).expect(200);
        expect(links.body.pullRequests).toEqual([expect.objectContaining({ externalId: 'acme/web#7', number: 7, prState: 'open', title: 'Login page', branch: 'feature/web-2-form', url: 'https://github.com/acme/web/pull/7' })]);
      }
      expect((await devLinks(a, t['WEB-3']!.id).expect(200)).body.pullRequests).toHaveLength(0);

      await deliver(webLinkId, 'pull_request', pr('closed', { state: 'closed', merged: true, merged_at: '2026-12-07T06:00:00Z' }), { secret: webHookSecret }).expect(200);
      for (const key of ['WEB-1', 'WEB-2']) {
        const links = await devLinks(a, t[key]!.id).expect(200);
        expect(links.body.pullRequests).toHaveLength(1);
        expect(links.body.pullRequests[0].prState).toBe('merged');
      }
      await deliver(webLinkId, 'pull_request', pr('reopened', { state: 'open', merged: false, merged_at: null }), { secret: webHookSecret }).expect(200);
      expect((await devLinks(a, t['WEB-2']!.id).expect(200)).body.pullRequests[0].prState).toBe('open');
      await deliver(webLinkId, 'pull_request', pr('closed', { state: 'closed', merged: false }), { secret: webHookSecret }).expect(200);
      expect((await devLinks(a, t['WEB-2']!.id).expect(200)).body.pullRequests[0].prState).toBe('closed');
      expect((await deliver(webLinkId, 'pull_request', pr('labeled'), { secret: webHookSecret }).expect(200)).body.status).toBe('IGNORED');
    });

    it('stores workflow runs on the project as build status (out-of-order events ignored)', async () => {
      await deliver(webLinkId, 'workflow_run', run('completed', 9001), { secret: webHookSecret }).expect(200);
      const stale = await deliver(webLinkId, 'workflow_run', run('in_progress', 9001), { secret: webHookSecret }).expect(200);
      expect(stale.body.status).toBe('IGNORED');
      await deliver(webLinkId, 'workflow_run', run('completed', 9002, { conclusion: 'failure', head_branch: 'develop', run_started_at: '2026-12-07T07:00:00Z' }), { secret: webHookSecret }).expect(200);

      const runs = await a.as('get', `/api/v1/projects/${web.id}/ci-runs?limit=10`).expect(200);
      expect(runs.body).toHaveLength(2);
      expect(runs.body[0]).toMatchObject({ externalId: '9002', conclusion: 'failure', state: 'failure', branch: 'develop', title: 'CI · develop' });
      expect(runs.body[1]).toMatchObject({ externalId: '9001', conclusion: 'success', state: 'success', status: 'completed', workflow: 'CI', branch: 'main', runNumber: 1, actor: 'devone' });
      expect((await a.as('get', `/api/v1/projects/${web.id}/ci-runs?limit=1`).expect(200)).body).toHaveLength(1);
      const stored = await db().tenant((tx) => tx.externalLink.findFirstOrThrow({ where: { tenantId: a.tenantId, externalType: 'workflow_run', externalId: '9001' } }), { tenantId: a.tenantId });
      expect(stored).toMatchObject({ entityType: 'project', entityId: web.id, provider: 'github' });
    });
  });

  describe('Jira Cloud', () => {
    it('connects with an API token only — non-Atlassian sites and passwords are rejected', async () => {
      const before = calls.length;
      const evil = await a.as('post', '/api/v1/integrations/jira/connect').send({ siteUrl: 'https://evil.example.com', email: JIRA_EMAIL, apiToken: JIRA_TOKEN }).expect(400);
      expect(evil.body.code).toBe('VALIDATION_ERROR');
      expect(evil.body.details[0].path).toBe('siteUrl');
      await a.as('post', '/api/v1/integrations/jira/connect').send({ siteUrl: 'http://acme.atlassian.net', email: JIRA_EMAIL, apiToken: JIRA_TOKEN }).expect(400);
      await a.as('post', '/api/v1/integrations/jira/connect').send({ siteUrl: 'https://acme.atlassian.net.evil.com', email: JIRA_EMAIL, apiToken: JIRA_TOKEN }).expect(400);
      const pw = await a.as('post', '/api/v1/integrations/jira/connect').send({ siteUrl: SITE, email: JIRA_EMAIL, password: 'hunter2hunter2hunter2' }).expect(400);
      expect(pw.body.code).toBe('PASSWORD_NOT_ACCEPTED');
      expect(calls.length).toBe(before);

      const wrong = await a.as('post', '/api/v1/integrations/jira/connect').send({ siteUrl: SITE, email: JIRA_EMAIL, apiToken: `${JIRA_TOKEN}x` }).expect(400);
      expect(wrong.body.code).toBe('JIRA_AUTH_FAILED');

      const res = await a.as('post', '/api/v1/integrations/jira/connect').send({ siteUrl: `${SITE}/jira/your-work`, email: JIRA_EMAIL, apiToken: JIRA_TOKEN }).expect(200);
      expect(res.body.connection).toMatchObject({ provider: 'jira', status: 'CONNECTED', displayName: 'acme.atlassian.net' });
      jiraConnectionId = res.body.connection.id;
      expect(callsTo('GET', /\/rest\/api\/3\/myself$/).at(-1)!.headers.get('authorization')).toBe(basic(JIRA_EMAIL, JIRA_TOKEN));
      const status = await a.as('get', '/api/v1/integrations/jira/status').expect(200);
      expect(status.body.connection).toMatchObject({ id: jiraConnectionId, siteUrl: SITE, accountName: 'Priya PM', lastSyncAt: null, lastError: null });
      for (const body of [res.body, status.body]) expect(JSON.stringify(body)).not.toContain(JIRA_TOKEN);
      const row = await db().tenant((tx) => tx.integrationConnection.findUniqueOrThrow({ where: { id: jiraConnectionId } }), { tenantId: a.tenantId });
      expect(row.credentialsEnc).not.toContain(JIRA_TOKEN);
      expect(row.config).toMatchObject({ siteUrl: SITE, accountName: 'Priya PM' });
    });

    it('lists Jira projects', async () => {
      const res = await a.as('get', '/api/v1/integrations/jira/projects').expect(200);
      expect(res.body).toEqual([
        { id: '10000', key: 'WEBJ', name: 'Web Jira', projectType: 'software', importedInto: null },
        { id: '10001', key: 'OPS', name: 'Ops', projectType: null, importedInto: null },
      ]);
    });

    it('imports a project and its issues once (paged, 429-tolerant) with correct mapping', async () => {
      webjIssues = [
        issue('20001', 'WEBJ-1', { summary: 'Checkout revamp', type: 'Epic', status: ['To Do', 'new'], priority: 'Medium' }),
        issue('20002', 'WEBJ-2', {
          summary: 'Pay with UPI',
          type: 'Story',
          status: ['In Progress', 'indeterminate'],
          priority: 'High',
          parent: { id: '20001', key: 'WEBJ-1', type: 'Epic' },
          description: adf('As a buyer I want to pay with UPI'),
        }),
        issue('20003', 'WEBJ-3', { summary: 'Crash on empty cart', type: 'Bug', status: ['Done', 'done'], priority: 'Highest', assigneeEmail: a.email.toUpperCase(), duedate: '2030-03-31', labels: ['checkout', 'p1'] }),
        issue('20004', 'WEBJ-4', { summary: 'Write UPI tests', type: 'Sub-task', status: ['Backlog', 'new'], priority: 'Lowest', parent: { id: '20002', key: 'WEBJ-2', type: 'Story' }, assigneeEmail: 'stranger@elsewhere.test' }),
      ];
      throttleSearches = 1;
      const searchesBefore = callsTo('GET', /\/search\/jql$/).length;
      const res = await a.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'webj' }).expect(200);
      expect(res.body).toMatchObject({ jiraProjectKey: 'WEBJ', projectCode: 'WEBJ', projectName: 'Web Jira', createdProject: true, created: 4, updated: 0, skipped: 0, truncated: false });
      jiraProjectId = res.body.projectId;
      expect(callsTo('GET', /\/search\/jql$/).length - searchesBefore).toBe(3); // 429, page 1, page 2
      expect(jqlSeen.at(-1)).toBe('project = 10000 ORDER BY created ASC');

      const tasks = (await a.as('get', `/api/v1/tasks?projectId=${jiraProjectId}&pageSize=100`).expect(200)).body.items as Record<string, any>[];
      const byTitle = Object.fromEntries(tasks.map((x) => [x.title, x]));
      expect(tasks).toHaveLength(4);
      expect(tasks.map((x) => x.key).sort()).toEqual(['WEBJ-1', 'WEBJ-2', 'WEBJ-3', 'WEBJ-4']);
      expect(byTitle['Checkout revamp']).toMatchObject({ type: 'EPIC', status: 'TODO', priority: 'MEDIUM' });
      expect(byTitle['Pay with UPI']).toMatchObject({ type: 'STORY', status: 'IN_PROGRESS', priority: 'HIGH', epicId: byTitle['Checkout revamp'].id, parentId: null });
      expect(byTitle['Crash on empty cart']).toMatchObject({ type: 'BUG', status: 'DONE', priority: 'HIGHEST', severity: 'MAJOR', dueDate: '2030-03-31', labels: ['checkout', 'p1'] });
      expect(byTitle['Crash on empty cart'].assignee.membershipId).toBe(a.membershipId);
      expect(byTitle['Crash on empty cart'].completedAt).toBe('2026-12-02T10:00:00.000Z');
      expect(byTitle['Write UPI tests']).toMatchObject({ type: 'TASK', status: 'TODO', priority: 'LOWEST', parentId: byTitle['Pay with UPI'].id, assignee: null });
      const story = await a.as('get', `/api/v1/tasks/${byTitle['Pay with UPI'].id}`).expect(200);
      expect(story.body.description).toBe('As a buyer I want to pay with UPI');

      const links = await devLinks(a, byTitle['Crash on empty cart'].id).expect(200);
      expect(links.body.connected).toEqual({ github: true, jira: true });
      expect(links.body.jiraIssues).toEqual([
        expect.objectContaining({ key: 'WEBJ-3', externalId: '20003', url: `${SITE}/browse/WEBJ-3`, status: 'Done', statusCategory: 'done', issueType: 'Bug', title: 'Crash on empty cart' }),
      ]);
      const listed = await a.as('get', '/api/v1/integrations/jira/projects').expect(200);
      expect(listed.body[0].importedInto).toEqual({ id: jiraProjectId, code: 'WEBJ', name: 'Web Jira' });
    });

    it('re-importing updates linked tasks instead of duplicating them', async () => {
      const again = await a.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'WEBJ' }).expect(200);
      expect(again.body).toMatchObject({ projectId: jiraProjectId, createdProject: false, created: 0, updated: 0, skipped: 4 });

      const tasks = (await a.as('get', `/api/v1/tasks?projectId=${jiraProjectId}&pageSize=100`).expect(200)).body.items as Record<string, any>[];
      const story = tasks.find((x) => x.title === 'Pay with UPI')!;
      // A finer Elqyra status in the same Jira category survives the sync.
      await a.as('patch', `/api/v1/tasks/${story.id}`).send({ status: 'CODE_REVIEW' }).expect(200);
      webjIssues[1]!.fields.status = { name: 'In Review', statusCategory: { key: 'indeterminate' } };
      webjIssues[2]!.fields.summary = 'Crash on empty cart (iOS)';
      webjIssues[2]!.fields.status = { name: 'Reopened', statusCategory: { key: 'indeterminate' } };
      webjIssues[2]!.fields.priority = { name: 'Low' };
      webjIssues[2]!.fields.duedate = null;

      const res = await a.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'WEBJ', targetProjectId: jiraProjectId }).expect(200);
      expect(res.body).toMatchObject({ created: 0, updated: 1, skipped: 3, createdProject: false });
      const after = (await a.as('get', `/api/v1/tasks?projectId=${jiraProjectId}&pageSize=100`).expect(200)).body.items as Record<string, any>[];
      expect(after).toHaveLength(4);
      const bug = after.find((x) => x.key === tasks.find((y) => y.title === 'Crash on empty cart')!.key)!;
      expect(bug).toMatchObject({ title: 'Crash on empty cart (iOS)', status: 'IN_PROGRESS', priority: 'LOW', dueDate: null, completedAt: null });
      expect(after.find((x) => x.id === story.id)!.status).toBe('CODE_REVIEW');
      const history = (await a.as('get', `/api/v1/tasks/${bug.id}/activity`).expect(200)).body as { type: string; data: Record<string, unknown> }[];
      expect(history.find((h) => h.type === 'STATUS_CHANGED')!.data).toMatchObject({ from: 'DONE', to: 'IN_PROGRESS', source: 'jira' });
      const issueLinks = await db().tenant((tx) => tx.externalLink.count({ where: { tenantId: a.tenantId, provider: 'jira', externalType: 'issue' } }), { tenantId: a.tenantId });
      expect(issueLinks).toBe(4);

      const conflictRes = await a.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'WEBJ', targetProjectId: web.id }).expect(409);
      expect(conflictRes.body.code).toBe('ALREADY_IMPORTED');
    });

    it('imports into an existing project using its task numbering', async () => {
      opsIssues = [issue('30001', 'OPS-1', { summary: 'Rotate certificates', type: 'Task', status: ['To Do', 'new'] })];
      const res = await a.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'OPS', targetProjectId: web.id }).expect(200);
      expect(res.body).toMatchObject({ projectId: web.id, projectCode: 'WEB', createdProject: false, created: 1 });
      const task = (await a.as('get', `/api/v1/tasks?projectId=${web.id}&q=Rotate`).expect(200)).body.items[0];
      expect(task).toMatchObject({ key: 'WEB-4', priority: 'MEDIUM', status: 'TODO' });
    });

    it('syncs every imported project incrementally and records lastSyncAt', async () => {
      webjIssues.push(issue('20005', 'WEBJ-5', { summary: 'Refund flow', type: 'Story', status: ['To Do', 'new'], parent: { id: '20001', key: 'WEBJ-1', type: 'Epic' } }));
      const seenBefore = jqlSeen.length;
      const res = await a.as('post', '/api/v1/integrations/jira/sync').expect(200);
      expect(res.body).toMatchObject({ created: 1, updated: 0, skipped: 5 });
      expect(res.body.projects).toEqual([
        expect.objectContaining({ jiraProjectKey: 'WEBJ', projectId: jiraProjectId, created: 1, error: null }),
        expect.objectContaining({ jiraProjectKey: 'OPS', projectId: web.id, created: 0, skipped: 1, error: null }),
      ]);
      const queries = jqlSeen.slice(seenBefore);
      expect(queries.length).toBeGreaterThanOrEqual(2);
      expect(queries.every((q) => /^project = 1000[01] AND updated >= "\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}" ORDER BY created ASC$/.test(q))).toBe(true);
      const status = await a.as('get', '/api/v1/integrations/jira/status').expect(200);
      expect(status.body.connection.lastSyncAt).not.toBeNull();
      expect(status.body.importedProjectCount).toBe(2);

      const imports = await a.as('get', '/api/v1/integrations/jira/imports').expect(200);
      expect(imports.body.map((i: { jiraProjectKey: string; issueCount: number; incomplete: boolean }) => [i.jiraProjectKey, i.issueCount, i.incomplete])).toEqual([
        ['WEBJ', 5, false],
        ['OPS', 1, false],
      ]);
      const refund = (await a.as('get', `/api/v1/tasks?projectId=${jiraProjectId}&q=Refund`).expect(200)).body.items[0];
      const epic = (await a.as('get', `/api/v1/tasks?projectId=${jiraProjectId}&q=Checkout`).expect(200)).body.items[0];
      expect(refund.epicId).toBe(epic.id);
    });

    it('a capped import resumes from where it stopped on the next sync', async () => {
      JiraService.maxIssuesPerRun = 3;
      try {
        const first = await a.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'BIG' }).expect(200);
        expect(first.body).toMatchObject({ projectCode: 'BIG', created: 3, truncated: true });
        const pending = (await a.as('get', '/api/v1/integrations/jira/imports').expect(200)).body.find((i: { jiraProjectKey: string }) => i.jiraProjectKey === 'BIG');
        expect(pending).toMatchObject({ issueCount: 3, incomplete: true, lastSyncedAt: null });
      } finally {
        JiraService.maxIssuesPerRun = 5000;
      }
      const seenBefore = jqlSeen.length;
      const res = await a.as('post', '/api/v1/integrations/jira/sync').expect(200);
      expect(res.body.projects.find((p: { jiraProjectKey: string }) => p.jiraProjectKey === 'BIG')).toMatchObject({ created: 2, updated: 0, skipped: 1, error: null });
      // Resumes from the last processed issue's creation minute (2026-11-03 10:00 UTC = 15:30 in Asia/Kolkata), not from the start.
      expect(jqlSeen.slice(seenBefore).filter((q) => q.startsWith('project = 10002'))[0]).toBe('project = 10002 AND created >= "2026/11/03 15:30" ORDER BY created ASC');
      const done = (await a.as('get', '/api/v1/integrations/jira/imports').expect(200)).body.find((i: { jiraProjectKey: string }) => i.jiraProjectKey === 'BIG');
      expect(done).toMatchObject({ issueCount: 5, incomplete: false });
      expect(done.lastSyncedAt).not.toBeNull();
      const tasks = (await a.as('get', `/api/v1/tasks?projectId=${done.project.id}&pageSize=100`).expect(200)).body.items as { key: string }[];
      expect(tasks.map((x) => x.key).sort()).toEqual(['BIG-1', 'BIG-2', 'BIG-3', 'BIG-4', 'BIG-5']);
    });

    it('records lastError and publishes integration.error when Jira fails, and clears it after recovery', async () => {
      failSearches = true;
      const res = await a.as('post', '/api/v1/integrations/jira/sync').expect(200);
      expect(res.body.projects.every((p: { error: string | null }) => p.error && /unavailable/i.test(p.error))).toBe(true);
      const status = await a.as('get', '/api/v1/integrations/jira/status').expect(200);
      expect(status.body.connection.status).toBe('ERROR');
      expect(status.body.connection.lastError).toMatch(/Sync failed for WEBJ, OPS/);
      const events = await db().tenant((tx) => tx.outboxEvent.findMany({ where: { tenantId: a.tenantId, type: 'integration.error' } }), { tenantId: a.tenantId });
      expect(events.some((e) => (e.payload as { connectionId: string; provider: string }).connectionId === jiraConnectionId)).toBe(true);
      const imp = await a.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'WEBJ' }).expect(502);
      expect(imp.body.code).toBe('JIRA_UNAVAILABLE');

      failSearches = false;
      await a.as('post', '/api/v1/integrations/jira/sync').expect(200);
      const ok = await a.as('get', '/api/v1/integrations/jira/status').expect(200);
      expect(ok.body.connection).toMatchObject({ status: 'CONNECTED', lastError: null });
    });
  });

  describe('isolation & permissions', () => {
    it("company B sees none of A's connections, links or activity", async () => {
      expect((await b.as('get', '/api/v1/integrations/github/status').expect(200)).body.connection).toBeNull();
      expect((await b.as('get', '/api/v1/integrations/github/links').expect(200)).body).toEqual([]);
      expect((await b.as('get', '/api/v1/integrations/github/events').expect(200)).body).toEqual([]);
      expect((await b.as('get', '/api/v1/integrations/jira/status').expect(200)).body.connection).toBeNull();
      expect((await b.as('get', '/api/v1/integrations/jira/imports').expect(200)).body).toEqual([]);
      await b.as('get', `/api/v1/projects/${web.id}/repositories`).expect(404);
      await b.as('get', `/api/v1/projects/${web.id}/ci-runs`).expect(404);
      await b.as('get', `/api/v1/tasks/${t['WEB-1']!.id}/external-links`).expect(404);
      await b.as('delete', `/api/v1/projects/${web.id}/repositories/${webLinkId}`).expect(404);
      await b.as('delete', `/api/v1/projects/${bWeb.id}/repositories/${webLinkId}`).expect(404);
      await b.as('delete', `/api/v1/integrations/connections/${ghConnectionId}`).expect(404);
      expect((await b.as('post', `/api/v1/projects/${bWeb.id}/repositories`).send({ repoFullName: 'acme/web' }).expect(400)).body.code).toBe('NOT_CONNECTED');
      expect((await b.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'WEBJ' }).expect(400)).body.code).toBe('NOT_CONNECTED');
      const bLinks = await devLinks(b, bTask.id).expect(200);
      expect(bLinks.body).toMatchObject({ commits: [], pullRequests: [], jiraIssues: [], connected: { github: false, jira: false } });
    });

    it("A's repository link can never write into B (same project code WEB)", async () => {
      await deliver(webLinkId, 'push', push([{ id: sha(5), message: `${bTask.key}: looks like B's task` }]), { secret: webHookSecret }).expect(200);
      expect((await devLinks(b, bTask.id).expect(200)).body.commits).toEqual([]);
      expect((await devLinks(a, t['WEB-1']!.id).expect(200)).body.commits.map((c: { sha: string }) => c.sha).sort()).toEqual([sha(1), sha(5)].sort());
      const bRows = await db().tenant((tx) => tx.externalLink.count({ where: { tenantId: b.tenantId } }), { tenantId: b.tenantId });
      expect(bRows).toBe(0);
    });

    it('employees cannot connect, import, sync or link repositories, but see development info on their tasks', async () => {
      await employee.as('post', '/api/v1/integrations/github/connect').send({ token: GH_TOKEN }).expect(403);
      await employee.as('post', '/api/v1/integrations/jira/connect').send({ siteUrl: SITE, email: JIRA_EMAIL, apiToken: JIRA_TOKEN }).expect(403);
      await employee.as('post', '/api/v1/integrations/jira/import').send({ jiraProjectKey: 'WEBJ' }).expect(403);
      await employee.as('post', '/api/v1/integrations/jira/sync').expect(403);
      await employee.as('get', '/api/v1/integrations/github/repos').expect(403);
      await employee.as('get', '/api/v1/integrations/jira/projects').expect(403);
      await employee.as('post', `/api/v1/projects/${web.id}/repositories`).send({ repoFullName: 'acme/web' }).expect(403);
      await employee.as('delete', `/api/v1/projects/${web.id}/repositories/${webLinkId}`).expect(403);

      const mine = await devLinks(employee, t['WEB-1']!.id).expect(200);
      expect(mine.body.commits.length).toBeGreaterThan(0);
      await devLinks(employee, t['WEB-3']!.id).expect(404);
      expect((await employee.as('get', `/api/v1/projects/${web.id}/ci-runs`).expect(200)).body).toHaveLength(2);
      expect((await employee.as('get', `/api/v1/projects/${web.id}/repositories`).expect(200)).body.repositories).toHaveLength(2);
      await employee.as('get', `/api/v1/projects/${jiraProjectId}/ci-runs`).expect(404);
    });
  });

  describe('unlink & disconnect', () => {
    it('unlinking removes the GitHub webhook (best effort) and stops deliveries', async () => {
      on('GET', `${GH}/repos/acme/web/hooks`, json([{ id: 101, config: { url: `http://localhost:5173/api/v1/webhooks/github/${webLinkId}` } }, { id: 55, config: { url: 'https://ci.example.com/hook' } }]));
      on('DELETE', `${GH}/repos/acme/web/hooks/101`, json(null, 204));
      await a.as('delete', `/api/v1/projects/${web.id}/repositories/${webLinkId}`).expect(204);
      expect(callsTo('DELETE', /^\/repos\/acme\/web\/hooks\/\d+$/).map((c) => c.url.pathname)).toEqual(['/repos/acme/web/hooks/101']);
      await deliver(webLinkId, 'ping', {}, { secret: webHookSecret }).expect(404);
      await a.as('delete', `/api/v1/projects/${web.id}/repositories/${webLinkId}`).expect(404);
      // History stays.
      expect((await devLinks(a, t['WEB-1']!.id).expect(200)).body.commits).toHaveLength(2);
    });

    it('disconnecting wipes credentials and webhook secrets but keeps linked history', async () => {
      on('GET', `${GH}/repos/acme/api/hooks`, json([]));
      await a.as('delete', `/api/v1/integrations/connections/${ghConnectionId}`).expect(204);
      await a.as('delete', `/api/v1/integrations/connections/${jiraConnectionId}`).expect(204);
      const left = await db().tenant(
        async (tx) => ({
          connections: await tx.integrationConnection.count({ where: { tenantId: a.tenantId } }),
          repoLinks: await tx.repositoryLink.count({ where: { tenantId: a.tenantId } }),
          externalLinks: await tx.externalLink.count({ where: { tenantId: a.tenantId } }),
        }),
        { tenantId: a.tenantId },
      );
      expect(left.connections).toBe(0);
      expect(left.repoLinks).toBe(0);
      expect(left.externalLinks).toBeGreaterThan(0);
      await deliver(apiLinkId, 'ping', {}, { secret: apiSecret }).expect(404);

      const links = await devLinks(a, t['WEB-1']!.id).expect(200);
      expect(links.body.connected).toEqual({ github: false, jira: false });
      expect(links.body.commits).toHaveLength(2);
      expect((await a.as('get', '/api/v1/integrations/github/status').expect(200)).body.connection).toBeNull();
      expect((await a.as('get', `/api/v1/projects/${web.id}/repositories`).expect(200)).body).toEqual({ githubConnected: false, repositories: [] });
      await a.as('get', '/api/v1/integrations/github/repos').expect(400);

      const audit = await db().tenant((tx) => tx.auditLog.findMany({ where: { tenantId: a.tenantId, action: { in: ['github.repository_linked', 'github.repository_unlinked', 'jira.project_imported', 'jira.synced', 'integration.connected', 'integration.disconnected'] } }, select: { action: true } }), { tenantId: a.tenantId });
      expect(new Set(audit.map((x) => x.action))).toEqual(new Set(['github.repository_linked', 'github.repository_unlinked', 'jira.project_imported', 'jira.synced', 'integration.connected', 'integration.disconnected']));
    });
  });
});
