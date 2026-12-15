import { describe, expect, it } from 'vitest';
import { ideaImageIdFromSrc, ideaImageIds, markdownExcerpt } from '@splec/shared';
import { codeSelection, imageMarkdown, insertLink, prefixLines, wrapSelection } from './markdown-edit';

describe('markdown toolbar edits', () => {
  it('wraps and unwraps the selection', () => {
    expect(wrapSelection('make it bold', 8, 12, '**')).toEqual({ value: 'make it **bold**', selectionStart: 10, selectionEnd: 14 });
    expect(wrapSelection('make it **bold**', 10, 14, '**')).toEqual({ value: 'make it bold', selectionStart: 8, selectionEnd: 12 });
    expect(wrapSelection('ab', 1, 1, '_', '_', 'text')).toEqual({ value: 'a_text_b', selectionStart: 2, selectionEnd: 6 });
  });

  it('adds, swaps and toggles line markers', () => {
    const bullets = prefixLines('one\ntwo\nthree', 0, 7, '- ');
    expect(bullets.value).toBe('- one\n- two\nthree');
    expect(prefixLines(bullets.value, 0, bullets.selectionEnd, '- ').value).toBe('one\ntwo\nthree');
    expect(prefixLines(bullets.value, 0, bullets.selectionEnd, (i) => `${i + 1}. `).value).toBe('1. one\n2. two\nthree');
    expect(prefixLines('# Title', 3, 3, '## ').value).toBe('## Title');
    expect(prefixLines('- [ ] task', 0, 0, '- ').value).toBe('- task');
  });

  it('builds links, code and image markdown', () => {
    expect(insertLink('see docs', 4, 8)).toEqual({ value: 'see [docs](https://)', selectionStart: 11, selectionEnd: 19 });
    expect(codeSelection('a b', 2, 3).value).toBe('a `b`');
    expect(codeSelection('x\nline 1\nline 2', 2, 15).value).toBe('x\n```\nline 1\nline 2\n```\n');
    expect(imageMarkdown('Q1 plan [draft].png', '/api/v1/idea-images/abc')).toBe('![Q1 plan draft](/api/v1/idea-images/abc)');
  });
});

describe('shared idea helpers', () => {
  const id = '0193b2f0-1c2d-7e3f-8a4b-5c6d7e8f9a0b';

  it('finds uploaded image references in markdown', () => {
    expect(ideaImageIds(`![a](/api/v1/idea-images/${id}) and ![b](/api/v1/idea-images/${id.toUpperCase()})`)).toEqual([id]);
    expect(ideaImageIdFromSrc(`/api/v1/idea-images/${id}`)).toBe(id);
    expect(ideaImageIdFromSrc(`https://app.example.com/api/v1/idea-images/${id}`)).toBe(id);
    expect(ideaImageIdFromSrc(`/api/v1/idea-images/${id}/raw`)).toBeNull();
    expect(ideaImageIdFromSrc('https://example.com/cat.png')).toBeNull();
  });

  it('makes a plain-text excerpt without headings', () => {
    const md = '# Plan\n\nHire **two** [engineers](https://x.y) in `Q1`.\n\n![chart](/img.png)\n\n- first\n- second\n\n```\ncode\n```';
    expect(markdownExcerpt(md)).toBe('Hire two engineers in Q1. first second');
    expect(markdownExcerpt('## Only a heading')).toBe('Only a heading');
    expect(markdownExcerpt('keep snake_case_names')).toBe('keep snake_case_names');
    expect(markdownExcerpt('a'.repeat(300), 10)).toBe(`${'a'.repeat(9)}…`);
  });
});
