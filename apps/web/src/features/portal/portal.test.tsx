import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import type { AuthSession, PortalMeDto } from '@splec/shared';
import { AppProviders } from '@/app/providers';
import { RequireAuth } from '@/app/guards';
import { __resetApiStateForTests } from '@/lib/api';
import { queryClient } from '@/lib/query-client';
import PortalApp from './PortalApp';
import { brandPalette, contrastRatio, invoiceStatus, parseHex, toPortalLink } from './lib';

const ID = '0190f0e2-1a2b-7c3d-8e4f-5a6b7c8d9e0f';

describe('portal helpers', () => {
  it('maps notification links to portal routes and drops team-only links', () => {
    expect(toPortalLink(`/portal/invoices/${ID}`)).toBe(`/portal/invoices/${ID}`);
    expect(toPortalLink(`/tasks?task=${ID}`)).toBe(`/portal/tasks/${ID}`);
    expect(toPortalLink(`/projects/${ID}`)).toBe(`/portal/projects/${ID}`);
    expect(toPortalLink(`/finance/invoices/${ID}`)).toBe(`/portal/invoices/${ID}`);
    expect(toPortalLink(`/finance/quotations/${ID}`)).toBe(`/portal/quotes/${ID}`);
    expect(toPortalLink('/people/employees/x')).toBeNull();
    expect(toPortalLink('/portalx/evil')).toBeNull();
    expect(toPortalLink(null)).toBeNull();
  });

  it('keeps brand colours readable on light and dark pages', () => {
    const light = brandPalette('#ffd60a', 'light')!;
    expect(contrastRatio(parseHex(light.primary)!, [255, 255, 255])).toBeGreaterThanOrEqual(3);
    const dark = brandPalette('#1e1b4b', 'dark')!;
    expect(contrastRatio(parseHex(dark.primary)!, [17, 17, 24])).toBeGreaterThanOrEqual(3);
    expect(brandPalette('#5b3fd9', 'light')).toEqual({ primary: '#5b3fd9', foreground: '#ffffff' });
    expect(brandPalette('red; background: url(x)', 'light')).toBeNull();
  });

  it('reads unpaid past-due invoices as overdue', () => {
    expect(invoiceStatus({ status: 'ISSUED', isOverdue: true }).label).toBe('Overdue');
    expect(invoiceStatus({ status: 'PARTIALLY_PAID', isOverdue: false }).label).toBe('Partially paid');
    expect(invoiceStatus({ status: 'PAID', isOverdue: false }).label).toBe('Paid');
  });
});

const baseSession: AuthSession = {
  user: { id: 'u1', email: 'asha@acme.test', secondaryEmail: null, firstName: 'Asha', lastName: 'Rao', avatarUrl: null, emailVerified: true, mfaEnabled: false, isPlatformAdmin: false },
  tenant: { id: 't1', name: 'Elqyra Studio', slug: 'elqyra-studio', status: 'ACTIVE', isDemo: false, logoUrl: null, currency: 'INR', timezone: 'Asia/Kolkata' },
  membership: { id: 'm1', roleId: 'r1', roleKey: 'client', roleName: 'Client', isOwner: false },
  permissions: ['portal.access'],
  memberships: [{ membershipId: 'm1', tenantId: 't1', tenantName: 'Elqyra Studio', tenantSlug: 'elqyra-studio', roleKey: 'client', roleName: 'Client', status: 'ACTIVE' }],
  subscription: null,
};

const me: PortalMeDto = {
  client: { id: 'c1', name: 'Acme Corp' },
  company: { name: 'Elqyra Studio', logoUrl: null, brandColor: '#0f766e', email: 'hello@elqyra.test', phone: null, website: null },
  user: { name: 'Asha Rao', firstName: 'Asha', email: 'asha@acme.test' },
  currency: 'INR',
  counts: { activeProjects: 1, unpaidInvoices: 1, pendingQuotes: 0, openRequests: 0 },
  outstanding: [{ currency: 'INR', amount: '11800.00' }],
  features: { quotes: false, onlinePayments: false },
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderPortal(fetchImpl: (url: string) => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'tok', expiresIn: 900 });
      return fetchImpl(url);
    }),
  );
  const router = createMemoryRouter(
    [
      {
        path: '/portal/*',
        element: (
          <RequireAuth>
            <PortalApp />
          </RequireAuth>
        ),
      },
    ],
    { initialEntries: ['/portal'] },
  );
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

async function waitFor<T>(predicate: () => T | null | undefined | false, timeout = 3000): Promise<T> {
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

describe('PortalApp', () => {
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
    document.documentElement.removeAttribute('style');
  });

  it('renders the branded client portal with only client navigation', async () => {
    await renderPortal((url) => {
      if (url.endsWith('/auth/me')) return json(200, baseSession);
      if (url.endsWith('/portal/me')) return json(200, me);
      if (url.includes('/portal/projects'))
        return json(200, [
          {
            id: 'p1',
            code: 'ACME',
            name: 'Acme Website',
            status: 'IN_PROGRESS',
            progress: 40,
            startDate: null,
            dueDate: null,
            completedAt: null,
            nextMilestone: { id: 'm1', name: 'Design sign-off', dueDate: null, status: 'PENDING' },
            milestoneCounts: { total: 2, completed: 0 },
            deliverableCounts: { total: 3, done: 1 },
            managerName: 'Priya',
            updatedAt: new Date().toISOString(),
          },
        ]);
      if (url.includes('/portal/invoices'))
        return json(200, {
          items: [{ id: 'i1', number: 'INV/2026-27/0001', status: 'ISSUED', isOverdue: false, issueDate: '2026-12-01', dueDate: '2026-12-16', currency: 'INR', total: '11800.00', amountPaid: '0.00', balanceDue: '11800.00', projectName: null }],
          total: 1,
          page: 1,
          pageSize: 5,
        });
      if (url.includes('/portal/activity')) return json(200, []);
      if (url.includes('/notifications/unread-count')) return json(200, { count: 2 });
      return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
    });
    const nav = await waitFor(() => document.querySelector('nav[aria-label="Portal"]'));
    expect(nav.textContent).toContain('Overview');
    expect(nav.textContent).toContain('Invoices');
    expect(nav.textContent).toContain('Support');
    expect(nav.textContent).not.toContain('Quotes');
    expect(text()).toContain('Client portal');
    expect(text()).toContain('Asha');
    await waitFor(() => text().includes('Acme Website'));
    await waitFor(() => text().includes('INV/2026-27/0001'));
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#0f766e');
    expect(document.querySelector('[aria-label="Notifications, 2 unread"]')).toBeTruthy();
    expect(document.title).toBe('Overview · Elqyra Studio client portal');
  });

  it('shows team members a friendly “client view” notice', async () => {
    await renderPortal((url) => {
      if (url.endsWith('/auth/me')) return json(200, { ...baseSession, permissions: ['dashboard.view', 'portal.manage'], membership: { ...baseSession.membership!, roleKey: 'owner', isOwner: true } });
      return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
    });
    await waitFor(() => text().includes('This is the client view'));
    expect(text()).toContain('Back to dashboard');
    expect(text()).toContain('Client portal settings');
  });

  it('explains when a client account is not linked to a client', async () => {
    await renderPortal((url) => {
      if (url.endsWith('/auth/me')) return json(200, baseSession);
      if (url.endsWith('/portal/me')) return json(403, { statusCode: 403, error: 'Forbidden', message: 'No portal', code: 'NO_PORTAL_ACCESS' });
      return json(404, { statusCode: 404, error: 'Not Found', message: 'Not found' });
    });
    await waitFor(() => text().includes('Your portal isn’t set up yet'));
    expect(text()).toContain('Sign out');
  });
});
