import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TaskDevLinksDto } from '@splec/shared';
import { TaskDevelopmentPanel } from '@/features/tasks/slots/TaskDevelopmentPanel';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const base: TaskDevLinksDto = { taskId: 't1', commits: [], pullRequests: [], jiraIssues: [], connected: { github: false, jira: false } };
const meta = { provider: 'github', url: null, state: null, occurredAt: '2026-12-07T04:30:00.000Z', updatedAt: '2026-12-07T05:00:00.000Z' };

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(dto: TaskDevLinksDto) {
  const fetchMock = vi.fn(async () => json(200, dto));
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <TaskDevelopmentPanel taskId="t1" taskKey="WEB-1" />
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 50 && !client.getQueryState(['integrations', 'dev-links', 't1'])?.dataUpdatedAt; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  // React Query notifies observers on a later tick — let that render settle.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  expect(fetchMock).toHaveBeenCalledWith('/api/v1/tasks/t1/external-links', expect.anything());
  return container.textContent ?? '';
}

describe('TaskDevelopmentPanel', () => {
  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.unstubAllGlobals();
  });

  it('renders nothing when nothing is linked and neither GitHub nor Jira is connected', async () => {
    expect(await render(base)).toBe('');
  });

  it('explains how to link work when GitHub is connected but nothing is linked yet', async () => {
    const text = await render({ ...base, connected: { github: true, jira: false } });
    expect(text).toContain('Development');
    expect(text).toContain('Mention WEB-1 in a commit message');
  });

  it('lists the Jira issue, pull requests with their state and commits', async () => {
    const text = await render({
      ...base,
      jiraIssues: [{ ...meta, id: 'j1', provider: 'jira', externalId: '20003', title: 'Crash on empty cart', state: 'Done', key: 'WEBJ-3', status: 'Done', statusCategory: 'done', issueType: 'Bug' }],
      pullRequests: [
        { ...meta, id: 'p1', externalId: 'acme/web#7', title: 'Login page', state: 'merged', number: 7, repo: 'acme/web', prState: 'merged', draft: false, branch: 'feature/web-1', author: 'devone' },
      ],
      commits: [
        { ...meta, id: 'c1', externalId: 'a'.repeat(40), title: 'WEB-1: build the login form', sha: 'a'.repeat(40), shortSha: 'aaaaaaa', message: 'WEB-1: build the login form', author: 'Dev One', branch: 'main', repo: 'acme/web' },
      ],
    });
    expect(text).toContain('WEBJ-3');
    expect(text).toContain('Crash on empty cart');
    expect(text).toContain('Login page');
    expect(text).toContain('Merged');
    expect(text).toContain('acme/web#7');
    expect(text).toContain('aaaaaaa');
    expect(text).toContain('WEB-1: build the login form');
    expect(text).toContain('Dev One');
  });
});
