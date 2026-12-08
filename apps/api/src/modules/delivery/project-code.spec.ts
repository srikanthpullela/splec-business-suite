import { PROJECT_CODE_REGEX } from '@splec/shared';
import { dedupeProjectCode, suggestProjectCode } from './project-code';

describe('suggestProjectCode', () => {
  it.each([
    ['Website Revamp', 'WR'],
    ['mobile app for acme corp ltd', 'MAFA'],
    ['Elqyra', 'ELQ'],
    ['ERP', 'ERP'],
    ['  e-commerce  platform ', 'ECP'],
    ['2025 Audit', 'P2A'],
    ['X', 'XPR'],
    ['Café Ordering', 'CO'],
  ])('%s → %s', (name, code) => {
    const out = suggestProjectCode(name);
    expect(out).toBe(code);
    expect(out).toMatch(PROJECT_CODE_REGEX);
  });

  it('falls back to a valid code for symbol-only names', () => {
    expect(suggestProjectCode('!!!')).toMatch(PROJECT_CODE_REGEX);
  });
});

describe('dedupeProjectCode', () => {
  it('returns the base when free', () => expect(dedupeProjectCode('WR', ['AB'])).toBe('WR'));
  it('adds the next free numeric suffix', () => expect(dedupeProjectCode('WR', ['WR', 'WR2', 'wr3'])).toBe('WR4'));
  it('truncates long bases to stay within 10 chars', () => {
    expect(dedupeProjectCode('ABCDEFGHIJ', ['ABCDEFGHIJ'])).toBe('ABCDEFGHI2');
    expect(dedupeProjectCode('ABCDEFGHIJ', ['ABCDEFGHIJ', ...Array.from({ length: 8 }, (_, i) => `ABCDEFGHI${i + 2}`)])).toBe('ABCDEFGH10');
  });
});
