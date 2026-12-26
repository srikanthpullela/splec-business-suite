import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WhereMembers } from './WhereMembers';

const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({
  api: { post: request },
  apiErrorMessage: () => 'WHERE members unavailable',
}));

const page = { generated_at: '2026-01-01T00:00:00.000Z', members: [{ id: 'one', display_name: 'Example', sign_in_methods: ['google', 'email'], last_sign_in_at: null, current_activity: 'unknown' }, { id: 'two', display_name: 'Other', sign_in_methods: [], last_sign_in_at: null, current_activity: 'recently_active' }], next_cursor: 'next-id' };
let container: HTMLDivElement;
let root: Root;

function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<MemoryRouter><WhereMembers /></MemoryRouter>));
}

async function click(label: string) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label);
  if (!button) throw new Error(`Missing button: ${label}`);
  await act(async () => { button.click(); });
}

describe('WHERE people', () => {
  afterEach(() => { act(() => root.unmount()); container.remove(); request.mockReset(); });

  it('loads on demand, labels unknown activity, and replaces the page on pagination', async () => {
    request.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...page, members: [], next_cursor: null });
    render();
    expect(request).not.toHaveBeenCalled();
    await click('View WHERE people');
    expect(container.textContent).toContain('Example');
    expect(container.textContent).toContain('google, email');
    expect(container.textContent).toContain('Unknown');
    expect(container.textContent).toContain('Recently active');
    expect(container.textContent).toContain('not that someone is online now');
    expect(container.textContent).toContain('Not available');
    expect(container.textContent).toContain('not necessarily the most recent');
    expect(request).toHaveBeenCalledWith('/integrations/where/members/page', {}, expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }));
    await click('Next page');
    expect(container.textContent).toContain('No WHERE accounts found.');
    expect(container.textContent).not.toContain('Example');
    expect(request).toHaveBeenLastCalledWith('/integrations/where/members/page', { after: 'next-id' }, expect.any(Object));
  });

  it('clears people after closing and hides old data on an error', async () => {
    request.mockResolvedValueOnce(page).mockRejectedValueOnce(new Error('unavailable'));
    render();
    await click('View WHERE people');
    await click('Next page');
    expect(container.textContent).toContain('WHERE members unavailable');
    expect(container.textContent).not.toContain('Example');
    await click('Close');
    expect(container.textContent).not.toContain('WHERE members unavailable');
    expect(container.textContent).toContain('View WHERE people');
  });

  it('aborts in-flight access on unmount', async () => {
    request.mockReturnValue(new Promise(() => {}));
    render();
    await click('View WHERE people');
    const signal = request.mock.calls[0][2].signal as AbortSignal;
    act(() => root.unmount());
    expect(signal.aborted).toBe(true);
  });
});
