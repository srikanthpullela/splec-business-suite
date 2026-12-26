import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import WhereIntegrationPage from './WhereIntegrationPage';

const state = vi.hoisted(() => ({ owner: false, put: vi.fn() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ can: () => true, session: { tenant: { id: 'one' }, membership: { isOwner: state.owner } } }) }));
vi.mock('@/lib/api', () => ({ api: { put: state.put }, apiErrorMessage: () => 'error' }));
vi.mock('./api', () => ({
  useWhereStatus: () => ({ data: { connection: { id: 'one' } } }),
  useWhereConnect: () => ({}),
  useWhereDisconnect: () => ({}),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => { state.put.mockReset(); state.owner = false; });

it('allows only owners to enter the separate secret and clears it after saving', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<WhereIntegrationPage />));
  expect(container.textContent).not.toContain('Owner-only WHERE members');
  state.owner = true;
  act(() => root.render(<WhereIntegrationPage />));
  expect(container.textContent).toContain('Owner-only WHERE members');
  const form = container.querySelectorAll('form')[1];
  const input = form.querySelector('input')!;
  const secret = 'b'.repeat(64);
  state.put.mockResolvedValue({});
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, secret);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(state.put).toHaveBeenCalledWith('/integrations/where/members/configuration', { secret }, { cache: 'no-store' });
  expect(input.value).toBe('');
  act(() => root.unmount());
  container.remove();
});
