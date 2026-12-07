import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Markdownish } from './Markdownish';

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function renderNotes(source: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Markdownish source={source} />));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('Markdownish', () => {
  it('renders changelog headings and bullet items with task keys', () => {
    const el = renderNotes('## ✨ Features\n- WEB-1: Checkout flow\n- WEB-2: Dark **mode**\n\n## 🐞 Bug fixes\n- WEB-3: Fix `login` crash');
    expect([...el.querySelectorAll('[role="heading"]')].map((h) => h.textContent)).toEqual(['✨ Features', '🐞 Bug fixes']);
    expect([...el.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['WEB-1 Checkout flow', 'WEB-2 Dark mode', 'WEB-3 Fix login crash']);
    expect(el.querySelector('strong')?.textContent).toBe('mode');
    expect(el.querySelector('code')?.textContent).toBe('login');
  });

  it('never interprets notes as HTML', () => {
    const el = renderNotes('Shipped <img src=x onerror="alert(1)"> today\n- <script>alert(1)</script>');
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('script')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror="alert(1)">');
  });
});
