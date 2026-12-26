import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import PlatformTenantsPage from './PlatformTenantsPage';

const state = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  useSession: () => ({ memberships: [
    { tenantId: 'member', status: 'ACTIVE' },
    { tenantId: 'suspended', status: 'ACTIVE' },
    { tenantId: 'revoked', status: 'SUSPENDED' },
  ] }),
}));
vi.mock('@/features/dashboard/useOpenBusiness', () => ({ useOpenBusiness: () => ({ open: state.open, opening: null }) }));
vi.mock('./api', () => ({
  usePlatformTenants: () => ({ data: [
    { id: 'member', name: 'Member Co', slug: 'member', status: 'ACTIVE', memberCount: 1, projectCount: 0, createdAt: '2026-01-01' },
    { id: 'other', name: 'Other Co', slug: 'other', status: 'ACTIVE', memberCount: 1, projectCount: 0, createdAt: '2026-01-01' },
    { id: 'suspended', name: 'Suspended Co', slug: 'suspended', status: 'SUSPENDED', memberCount: 1, projectCount: 0, createdAt: '2026-01-01' },
    { id: 'revoked', name: 'Revoked Co', slug: 'revoked', status: 'ACTIVE', memberCount: 1, projectCount: 0, createdAt: '2026-01-01' },
  ] }),
  usePlatformPlans: () => ({ data: [] }),
  useUpdatePlatformTenant: () => ({ mutateAsync: vi.fn() }),
}));

describe('Platform business list', () => {
  it('only offers dashboard access for active membership in an available business', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<MemoryRouter><PlatformTenantsPage /></MemoryRouter>));
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows[1].textContent).toContain('Membership required');
    expect(rows[2].textContent).toContain('Company unavailable');
    expect(rows[3].textContent).toContain('Membership required');
    const button = [...rows[0].querySelectorAll('button')].find((item) => item.textContent === 'Open');
    expect(button).toBeTruthy();
    await act(async () => { button!.click(); });
    expect(state.open).toHaveBeenCalledWith('member', 'Member Co');
    act(() => root.unmount());
    container.remove();
  });
});
