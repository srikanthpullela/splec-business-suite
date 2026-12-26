import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WhereDashboardCard } from './WhereDashboardCard';

const state = vi.hoisted(() => ({ result: {} as Record<string, unknown>, owner: false }));
vi.mock('./api', () => ({ useWhereMetrics: () => state.result }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ can: () => true, session: { membership: { isOwner: state.owner }, tenant: { id: 'tenant' } } }) }));

let root: Root | undefined;
let container: HTMLDivElement;

function render(result: Record<string, unknown>) {
  state.result = result;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<MemoryRouter><WhereDashboardCard /></MemoryRouter>));
  return container.textContent ?? '';
}

describe('WHERE dashboard', () => {
  afterEach(() => { act(() => root?.unmount()); container.remove(); state.owner = false; });

  it('distinguishes unconfigured from empty activity', () => {
    const text = render({ data: { status: 'unconfigured' } });
    expect(text).toContain('WHERE is not connected');
    expect(text).toContain('Set up WHERE');
  });

  it('labels a stale snapshot and distinguishes memberships from people', () => {
    const text = render({ data: { status: 'ok', stale: true, metrics: {
      generated_at: '2026-12-26T12:00:00.000Z', profiles: 5, active_trips: 2, active_trip_memberships: 3, active_trip_members: 1,
    } } });
    expect(text).toContain('Stale snapshot');
    expect(text).toContain('Approved trip memberships');
    expect(text).toContain('Distinct trip members');
    expect(text).toContain('Not login or online activity');
  });

  it('does not present cached numbers after a refresh fails', () => {
    const text = render({ error: new Error('unavailable'), data: { status: 'ok', metrics: { profiles: 98765 } }, refetch: vi.fn() });
    expect(text).toContain('WHERE metrics are unavailable');
    expect(text).not.toContain('98,765');
  });

  it('shows member access only to the company owner', () => {
    state.owner = true;
    expect(render({ data: { status: 'unconfigured' } })).toContain('View WHERE people');
  });
});
