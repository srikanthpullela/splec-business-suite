// Pure helpers for the markdown editor's toolbar: each takes the textarea value and selection and
// returns the new value and selection, so they are easy to test and keep the editor controlled.

export interface TextEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const BLOCK_MARKER = /^(?:#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;

/** Wraps the selection in `before`/`after` (inserting `placeholder` when nothing is selected); unwraps when already wrapped. */
export function wrapSelection(value: string, start: number, end: number, before: string, after = before, placeholder = 'text'): TextEdit {
  const selected = value.slice(start, end);
  if (selected.length >= before.length + after.length && selected.startsWith(before) && selected.endsWith(after)) {
    const inner = selected.slice(before.length, selected.length - after.length);
    return { value: value.slice(0, start) + inner + value.slice(end), selectionStart: start, selectionEnd: start + inner.length };
  }
  if (start >= before.length && value.slice(start - before.length, start) === before && value.slice(end, end + after.length) === after) {
    return {
      value: value.slice(0, start - before.length) + selected + value.slice(end + after.length),
      selectionStart: start - before.length,
      selectionEnd: end - before.length,
    };
  }
  const text = selected || placeholder;
  return {
    value: value.slice(0, start) + before + text + after + value.slice(end),
    selectionStart: start + before.length,
    selectionEnd: start + before.length + text.length,
  };
}

/**
 * Prefixes every line touched by the selection (headings, quotes, lists). A function prefix gets
 * the line index (numbered lists). Any existing heading/quote/list marker is replaced; when every
 * line already has this kind of marker, they are removed instead (toggle).
 */
export function prefixLines(value: string, start: number, end: number, prefix: string | ((index: number) => string)): TextEdit {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const stop = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const nextBreak = value.indexOf('\n', stop);
  const lineEnd = nextBreak === -1 ? value.length : nextBreak;
  const lines = value.slice(lineStart, lineEnd).split('\n');
  const escaped = typeof prefix === 'string' ? prefix.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const checklist = typeof prefix === 'string' && prefix.includes('[');
  const own = typeof prefix === 'function' ? /^\d+[.)]\s+/ : new RegExp(`^${escaped}\\s+${checklist ? '' : '(?!\\[[ xX]\\]\\s)'}`);
  const toggleOff = lines.every((l) => own.test(l) || !l.trim());
  const next = lines.map((line, i) => {
    if (!line.trim()) return line;
    const bare = line.replace(BLOCK_MARKER, '');
    return toggleOff ? bare : (typeof prefix === 'function' ? prefix(i) : prefix) + bare;
  });
  const block = next.join('\n');
  return { value: value.slice(0, lineStart) + block + value.slice(lineEnd), selectionStart: lineStart, selectionEnd: lineStart + block.length };
}

/** Inline code for a selection within one line, a fenced block otherwise. */
export function codeSelection(value: string, start: number, end: number): TextEdit {
  const selected = value.slice(start, end);
  if (!selected.includes('\n')) return wrapSelection(value, start, end, '`', '`', 'code');
  const before = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
  const block = `${before}\`\`\`\n${selected.replace(/\n$/, '')}\n\`\`\`\n`;
  return { value: value.slice(0, start) + block + value.slice(end), selectionStart: start + before.length + 4, selectionEnd: start + block.length - 5 };
}

/** `[selection](https://)` with the URL selected, ready to paste over. */
export function insertLink(value: string, start: number, end: number): TextEdit {
  const label = value.slice(start, end).replace(/\n+/g, ' ') || 'link text';
  const markdown = `[${label}](https://)`;
  const urlStart = start + label.length + 3;
  return { value: value.slice(0, start) + markdown + value.slice(end), selectionStart: urlStart, selectionEnd: urlStart + 'https://'.length };
}

/** Replaces the selection with `text` and puts the caret after it. */
export function insertText(value: string, start: number, end: number, text: string): TextEdit {
  const caret = start + text.length;
  return { value: value.slice(0, start) + text + value.slice(end), selectionStart: caret, selectionEnd: caret };
}

/** Markdown for an image, with alt text from the file name. */
export function imageMarkdown(fileName: string, url: string): string {
  const alt = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || 'image';
  return `![${alt}](${url})`;
}
