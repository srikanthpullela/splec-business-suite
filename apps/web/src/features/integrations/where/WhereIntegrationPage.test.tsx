import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import WhereIntegrationPage from './WhereIntegrationPage';

const state = vi.hoisted(() => ({ owner: false, get: vi.fn() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ can: () => true, session: { tenant: { id: 'one' }, membership: { isOwner: state.owner } } }) }));
vi.mock('@/lib/api', () => ({ api: { get: state.get }, apiErrorMessage: () => 'error' }));
vi.mock('./api', () => ({
  useWhereStatus: () => ({ data: { connection: { id: 'one' } } }),
  useWhereDisconnect: () => ({}),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => { state.get.mockReset(); state.owner = false; });

it('shows owners the member status without exposing a member-secret form', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<WhereIntegrationPage />));
  expect(container.textContent).not.toContain('Owner-only WHERE members');
  expect(state.get).not.toHaveBeenCalled();
  state.owner = true;
  state.get.mockResolvedValue({ configured: true });
  await act(async () => { root.render(<WhereIntegrationPage />); });
  expect(container.textContent).toContain('Member access is configured.');
  expect(container.textContent).toContain('not entered in the browser');
  expect(container.querySelectorAll('form')).toHaveLength(0);
  expect(container.textContent).toContain('node scripts/where-provision.mjs');
  expect(state.get).toHaveBeenCalledWith('/integrations/where/members/status', expect.objectContaining({ cache: 'no-store' }));
  act(() => root.unmount());
  container.remove();
});
