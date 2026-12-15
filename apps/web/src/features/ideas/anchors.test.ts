import { afterEach, describe, expect, it } from 'vitest';
import { anchorFor, locateAnchor, rangeFromSpan, spanFromRange, trimSpan } from './anchors';

function render(html: string) {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('text anchors', () => {
  it('turns a selection across elements into an anchor and finds it again as a range', () => {
    const root = render('<h2>Plan</h2>\n<p>Hire <strong>two engineers</strong> in Q1 and two in Q2.</p>');
    const text = root.textContent!;
    const selection = document.createRange();
    selection.setStart(root.querySelector('strong')!.firstChild!, 4);
    selection.setEnd(root.querySelector('p')!.lastChild!, 6);

    const span = spanFromRange(root, selection)!;
    const anchor = anchorFor(text, span);
    expect(anchor).toMatchObject({ quote: 'engineers in Q1', prefix: 'Plan\nHire two ', suffix: ' and two in Q2.', start: span.start });
    expect(rangeFromSpan(root, locateAnchor(text, anchor)!)!.toString()).toBe('engineers in Q1');
  });

  it('tells repeated passages apart by their surrounding text, also after edits', () => {
    const text = 'two in Q1 and two in Q2';
    const second = anchorFor(text, { start: 14, end: 17 });
    expect(locateAnchor(text, second)).toEqual({ start: 14, end: 17 });

    const edited = 'Plan: two in Q1, then two in Q2';
    const at = edited.indexOf('two in Q2');
    expect(locateAnchor(edited, second)).toEqual({ start: at, end: at + 3 });
  });

  it('gives up when the passage was removed or the selection is outside the idea', () => {
    expect(locateAnchor('nothing here', { quote: 'missing', prefix: '', suffix: '' })).toBeNull();
    const root = render('<p>inside</p>');
    const elsewhere = document.createRange();
    elsewhere.selectNodeContents(render('<p>outside</p>'));
    expect(spanFromRange(root, elsewhere)).toBeNull();
    expect(rangeFromSpan(root, { start: 2, end: 99 })).toBeNull();
  });

  it('trims whitespace around a selection and ignores blank ones', () => {
    const text = 'Hire two\nengineers ';
    expect(trimSpan(text, { start: 4, end: 19 })).toEqual({ start: 5, end: 18 });
    expect(trimSpan(text, { start: 8, end: 9 })).toBeNull();
  });
});
