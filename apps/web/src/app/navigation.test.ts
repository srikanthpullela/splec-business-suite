import { describe, expect, it } from 'vitest';
import { filterNavigation, matchNav, NAV_SECTIONS } from './navigation';
import { buildBreadcrumbs } from './layout/Breadcrumbs';

const ids = (sections: ReturnType<typeof filterNavigation>) => sections.flatMap((s) => s.items.map((i) => i.id));

describe('filterNavigation', () => {
  it('hides items without permission and drops empty sections', () => {
    const sections = filterNavigation(NAV_SECTIONS, { permissions: ['dashboard.view', 'leads.view'], isPlatformAdmin: false });
    const visible = ids(sections);
    expect(visible).toContain('dashboard');
    expect(visible).toContain('leads');
    expect(visible).toContain('crm'); // any-of: leads.view OR clients.view
    expect(visible).not.toContain('clients');
    expect(visible).not.toContain('invoices');
    expect(sections.map((s) => s.id)).not.toContain('people');
    expect(sections.map((s) => s.id)).not.toContain('administration');
    expect(sections.map((s) => s.id)).not.toContain('platform');
  });

  it('shows "soon" items when their permissions match', () => {
    const visible = ids(filterNavigation(NAV_SECTIONS, { permissions: ['reports.view'], isPlatformAdmin: false }));
    expect(visible).toEqual(expect.arrayContaining(['analytics', 'reports']));
    expect(visible).not.toContain('quotations');
  });

  it('shows the platform section only to platform admins', () => {
    const sections = filterNavigation(NAV_SECTIONS, { permissions: [], isPlatformAdmin: true });
    expect(sections.map((s) => s.id)).toContain('platform');
    expect(ids(sections)).toEqual(expect.arrayContaining(['platform-overview', 'platform-tenants', 'platform-plans']));
  });
});

describe('matchNav & breadcrumbs', () => {
  it('matches the longest live prefix', () => {
    expect(matchNav('/crm/leads/123')?.item.id).toBe('leads');
    expect(matchNav('/crm')?.item.id).toBe('crm');
    expect(matchNav('/integrations/webhooks')?.item.id).toBe('webhooks');
    expect(matchNav('/soon/quotations')?.item.id).toBe('quotations');
    expect(matchNav('/nope')).toBeUndefined();
  });

  it('builds crumbs for detail and editor routes', () => {
    expect(buildBreadcrumbs('/finance/invoices/abc/edit', null).map((c) => c.label)).toEqual([
      'Finance',
      'Invoices',
      'Details',
      'Edit',
    ]);
    expect(buildBreadcrumbs('/crm/clients/1', 'Acme Corp').map((c) => c.label)).toEqual(['Business', 'Clients', 'Acme Corp']);
  });
});
