import { IDEA_QUOTE_CONTEXT, type IdeaAnchorDto, type IdeaAnchorInput } from '@splec/shared';

// Word-style comments on a rendered idea. A passage is identified by character offsets into the
// rendered text (`root.textContent`), stored as the quoted text plus a little context on each side
// so it can be found again after the idea is edited (like a W3C TextQuoteSelector).

export interface TextSpan {
  start: number;
  end: number;
}

/** Offsets of a DOM range within `root`'s text, or null when the range is not entirely inside `root`. */
export function spanFromRange(root: Node, range: Range): TextSpan | null {
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const before = (root.ownerDocument ?? document).createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { start, end: start + range.toString().length };
}

/** The anchor for a passage of `text`: the quote plus up to IDEA_QUOTE_CONTEXT characters around it. */
export function anchorFor(text: string, span: TextSpan): Required<IdeaAnchorInput> {
  return {
    quote: text.slice(span.start, span.end),
    prefix: text.slice(Math.max(0, span.start - IDEA_QUOTE_CONTEXT), span.start),
    suffix: text.slice(span.end, span.end + IDEA_QUOTE_CONTEXT),
    start: span.start,
  };
}

/** Drops whitespace at either end of a span (double-click selections often include a space); null when nothing is left. */
export function trimSpan(text: string, span: TextSpan): TextSpan | null {
  let { start, end } = span;
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  return end > start ? { start, end } : null;
}

function sharedSuffix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function sharedPrefix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Where an anchor's quote is in (possibly edited) text: the occurrence whose surrounding text
 * matches best, then the one closest to where it was. Null when the quote no longer appears.
 */
export function locateAnchor(text: string, anchor: Pick<IdeaAnchorDto, 'quote' | 'prefix' | 'suffix'> & { start?: number | null }): TextSpan | null {
  const { quote, prefix, suffix } = anchor;
  if (!quote) return null;
  let best: number | null = null;
  let bestScore = -Infinity;
  for (let i = text.indexOf(quote); i !== -1; i = text.indexOf(quote, i + 1)) {
    const context = sharedSuffix(text.slice(Math.max(0, i - prefix.length), i), prefix) + sharedPrefix(text.slice(i + quote.length, i + quote.length + suffix.length), suffix);
    const score = context - (anchor.start != null ? Math.abs(i - anchor.start) / 1e7 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best === null ? null : { start: best, end: best + quote.length };
}

/** A DOM range covering the text between two offsets of `root`'s text, or null when out of bounds. */
export function rangeFromSpan(root: Node, span: TextSpan): Range | null {
  if (span.end <= span.start) return null;
  const doc = root.ownerDocument ?? document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let start: { node: Text; offset: number } | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const len = node.data.length;
    if (!start && span.start < pos + len) start = { node, offset: span.start - pos };
    if (start && span.end <= pos + len) {
      const range = doc.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(node, span.end - pos);
      return range;
    }
    pos += len;
  }
  return null;
}

/** Text offset under a screen point inside `root` (e.g. where a highlighted passage was clicked). */
export function offsetAtPoint(root: Node, x: number, y: number): number | null {
  const doc = (root.ownerDocument ?? document) as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  let node: Node | null = null;
  let offset = 0;
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) ({ offsetNode: node, offset } = pos);
  } else if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) ({ startContainer: node, startOffset: offset } = range);
  }
  if (!node || !root.contains(node)) return null;
  const point = doc.createRange();
  point.setStart(node, offset);
  return spanFromRange(root, point)?.start ?? null;
}
