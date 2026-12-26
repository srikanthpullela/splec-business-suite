import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BusinessesPage from './BusinessesPage';

const state = vi.hoisted(() => ({
  session: {
    user: { isPlatformAdmin: false },
    tenant: { id: 'a', status: 'ACTIVE' },
    permissions: ['dashboard.view'],
    memberships: [
      { tenantId: 'a', tenantName: 'Alpha', roleName: 'Owner', status: 'ACTIVE' },
      { tenantId: 'b', tenantName: 'Beta', roleName: 'Member', status: 'ACTIVE' },
      { tenantId: 'c', tenantName: 'Closed', roleName: 'Member', status: 'SUSPENDED' },
    ],
  },
  switchTenant: vi.fn(),
  navigate: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  useSession: () => state.session,
  useAuth: () => ({ session: state.session, switchTenant: state.switchTenant }),
}));
vi.mock('sonner', () => ({ toast: { info: state.info, error: state.error } }));
vi.mock('react-router', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-router')>(),
  useNavigate: () => state.navigate,
}));

describe('My businesses', () => {
  let root: Root;
  let container: HTMLDivElement;

  function renderPage() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<MemoryRouter><BusinessesPage /></MemoryRouter>));
  }

  async function open(index: number) {
    const buttons = container.querySelectorAll('button');
    await act(async () => { buttons[index].click(); });
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('lists only active memberships and opens the current dashboard without switching', async () => {
    renderPage();
    expect(container.textContent).toContain('Alpha (current)');
    expect(container.textContent).toContain('Beta');
    expect(container.textContent).not.toContain('Closed');
    await open(0);
    expect(state.navigate).toHaveBeenCalledWith('/dashboard');
    expect(state.switchTenant).not.toHaveBeenCalled();
  });

  it('switches to a member business before opening its dashboard', async () => {
    state.switchTenant.mockResolvedValue({ tenant: { id: 'b', status: 'ACTIVE' }, permissions: ['dashboard.view'] });
    renderPage();
    await open(1);
    expect(state.navigate).toHaveBeenCalledWith('/dashboard');
    expect(state.switchTenant).toHaveBeenCalledWith('b');
  });

  it('does not open a dashboard without permission in the target business', async () => {
    state.switchTenant.mockResolvedValue({ tenant: { id: 'b', status: 'ACTIVE' }, permissions: ['portal.access'] });
    renderPage();
    await open(1);
    expect(state.navigate).toHaveBeenCalledWith('/');
    expect(state.info).toHaveBeenCalledWith(expect.stringContaining('not available'), expect.anything());
    expect(state.navigate).not.toHaveBeenCalledWith('/dashboard');
  });

  it('reports a rejected switch without navigating', async () => {
    state.switchTenant.mockRejectedValue(new Error('Membership revoked'));
    renderPage();
    await open(1);
    expect(state.error).toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('does not open a suspended business dashboard', async () => {
    state.switchTenant.mockResolvedValue({ tenant: { id: 'b', status: 'SUSPENDED' }, permissions: ['dashboard.view'] });
    renderPage();
    await open(1);
    expect(state.navigate).toHaveBeenCalledWith('/businesses');
    expect(state.error).toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalledWith('/dashboard');
  });
});
