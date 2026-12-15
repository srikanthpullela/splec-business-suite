import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import type { AuthSession } from '@splec/shared';
import { __resetApiStateForTests } from '@/lib/api';
import { queryClient } from '@/lib/query-client';
import { AppProviders } from './providers';
import { appRoutes } from './router';

const session: AuthSession = {
  user: {
    id: 'u1',
    email: 'asha@acme.test',
    secondaryEmail: null,
    firstName: 'Asha',
    lastName: 'Rao',
    avatarUrl: null,
    emailVerified: false,
    mfaEnabled: false,
    isPlatformAdmin: false,
  },
  tenant: { id: 't1', name: 'Acme Digital', slug: 'acme', status: 'TRIAL', isDemo: false, logoUrl: null, currency: 'INR', timezone: 'Asia/Kolkata' },
  membership: { id: 'm1', roleId: 'r1', roleKey: 'owner', roleName: 'Owner', isOwner: true },
  permissions: ['dashboard.view', 'leads.view', 'invoices.view'],
  memberships: [
    { membershipId: 'm1', tenantId: 't1', tenantName: 'Acme Digital', tenantSlug: 'acme', roleKey: 'owner', roleName: 'Owner', status: 'ACTIVE' },
  ],
  subscription: {
    planKey: 'professional',
    planName: 'Professional',
    status: 'TRIALING',
    trialEndsAt: new Date(Date.now() + 12 * 86_400_000).toISOString(),
    currentPeriodEnd: null,
  },
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderAt(path: string) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
    );
  });
}

/** Polls until `predicate` returns a truthy value (lazy routes + fetches resolve asynchronously; the first
 * render of a lazy route compiles it, which can take seconds when the whole suite runs in parallel). */
async function waitFor<T>(predicate: () => T | null | undefined | false, timeout = 10_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error('waitFor timed out:\n' + document.body.textContent);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
}

const text = () => document.body.textContent ?? '';

describe('app shell (smoke)', { timeout: 20_000 }, () => {
  beforeEach(() => {
    __resetApiStateForTests();
    queryClient.clear();
    window.matchMedia ??= ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.unstubAllGlobals();
  });

  it('sends anonymous users to the login page and shows the demo option when enabled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/auth/config')
          ? json(200, { demoLoginEnabled: true, registrationEnabled: false, emailEnabled: false })
          : json(401, { statusCode: 401, error: 'Unauthorized', message: 'No session' }),
      ),
    );
    await renderAt('/dashboard');
    await waitFor(() => text().includes('Welcome back'));
    expect(text()).toContain('Please sign in to continue.');
    await waitFor(() => text().includes('Explore the demo company'));
    expect(text()).not.toContain('Create an account');
  });

  it('renders the shell with permission-filtered navigation for signed-in users', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'tok', expiresIn: 900 });
        if (url.endsWith('/auth/me')) return json(200, session);
        if (url.includes('/notifications/unread-count')) return json(200, { count: 3 });
        return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
      }),
    );
    await renderAt('/crm/leads');
    const nav = await waitFor(() => document.querySelector('nav[aria-label="Main"]'));
    expect(nav.textContent).toContain('Leads');
    expect(nav.textContent).toContain('Invoices');
    expect(nav.textContent).not.toContain('Clients');
    expect(nav.textContent).not.toContain('Employees');
    const h1 = await waitFor(() => document.querySelector('main h1'));
    expect(h1.textContent).toBe('Leads');
    expect(text()).toMatch(/Professional trial · 12 days left/);
    expect(text()).toContain('Verify your email address.');
    await waitFor(() => document.querySelector('[aria-label="Notifications, 3 unread"]'));
  });

  it('shows a 403 state for pages the user cannot access', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'tok', expiresIn: 900 });
        if (url.endsWith('/auth/me')) return json(200, session);
        return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
      }),
    );
    await renderAt('/settings/roles');
    await waitFor(() => text().includes("You don't have access to this page"));
  });

  it('saves and clears the optional secondary email in account settings', async () => {
    let secondaryEmail: string | null = null;
    const saved: (string | null)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'tok', expiresIn: 900 });
        if (url.endsWith('/auth/me') && init?.method === 'PATCH') {
          secondaryEmail = JSON.parse(String(init.body)).secondaryEmail;
          saved.push(secondaryEmail);
          return json(200, {});
        }
        if (url.endsWith('/auth/me')) return json(200, { ...session, user: { ...session.user, secondaryEmail } });
        return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
      }),
    );
    await renderAt('/account');
    const field = await waitFor(() => document.querySelector<HTMLInputElement>('input[name="secondaryEmail"]'));
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const submit = async (value: string) => {
      await act(async () => {
        setValue.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => field.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    };
    await submit('personal@example.com');
    await waitFor(() => saved.length === 1);
    expect(saved[0]).toBe('personal@example.com');
    await submit('');
    await waitFor(() => saved.length === 2);
    expect(saved[1]).toBeNull();
  });

  it('offers a test email for a saved secondary address and shows why delivery failed', async () => {
    const tests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'tok', expiresIn: 900 });
        if (url.endsWith('/auth/secondary-email/test') && init?.method === 'POST') {
          tests.push(url);
          return json(424, {
            statusCode: 424, error: 'Failed Dependency', code: 'EMAIL_DELIVERY_FAILED',
            message: 'The mail server rejected the SMTP login: 535 Authentication failed',
          });
        }
        if (url.endsWith('/auth/me')) return json(200, { ...session, user: { ...session.user, secondaryEmail: 'personal@example.com' } });
        return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
      }),
    );
    await renderAt('/account');
    const button = await waitFor(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Send test email'));
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    await waitFor(() => text().includes('535 Authentication failed'));
    expect(tests).toHaveLength(1);

    const field = document.querySelector<HTMLInputElement>('input[name="secondaryEmail"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'other@example.com');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await waitFor(() => button.disabled);
  });

  it('creates a ticket directly in the current sprint', async () => {
    const sprintId = '9d2a1660-d22a-4a43-92a1-07a54457389b';
    const projectId = '413e9dfa-516f-4bbd-98d9-68602848251e';
    const sprint = {
      id: sprintId, projectId, project: { id: projectId, code: 'EML', name: 'Email Project' },
      name: 'Sprint Alpha', status: 'PLANNED', goal: null, startDate: null, endDate: null,
      completedAt: null, committedPoints: null, daysLeft: null, hiddenTaskCount: 0, summary: null,
      stats: { totalTasks: 0, doneTasks: 0, totalPoints: 0, donePoints: 0, unestimatedTasks: 0 }, columns: [],
    };
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'tok', expiresIn: 900 });
        if (url.endsWith('/auth/me')) return json(200, { ...session, permissions: ['tasks.view_all', 'sprints.manage', 'tasks.create'] });
        if (url.endsWith(`/sprints/${sprintId}`)) return json(200, sprint);
        if (url.endsWith('/tasks') && init?.method === 'POST') {
          bodies.push(JSON.parse(String(init.body)));
          return json(201, { id: 'ticket', key: 'EML-1', title: 'Build checkout' });
        }
        return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
      }),
    );
    await renderAt(`/sprints/${sprintId}`);
    const button = await waitFor(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Create task')));
    await act(async () => button.click());
    const title = await waitFor(() => document.querySelector<HTMLInputElement>('input[name="title"]'));
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Build checkout');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => title.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await waitFor(() => bodies.length === 1);
    expect(bodies[0]).toMatchObject({ title: 'Build checkout', projectId, sprintId });
  });
});
