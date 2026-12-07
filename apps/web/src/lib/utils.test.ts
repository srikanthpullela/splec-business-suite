import { describe, expect, it } from 'vitest';
import { formatCurrency, initials, safeRedirect } from './utils';

describe('formatCurrency', () => {
  it('formats INR with Indian digit grouping', () => {
    expect(formatCurrency('1234567.5')).toBe('₹12,34,567.50');
    expect(formatCurrency(0)).toBe('₹0.00');
  });

  it('supports other currencies and locales', () => {
    expect(formatCurrency(1234.5, 'USD', 'en-US')).toBe('$1,234.50');
  });

  it('returns an em dash for empty or invalid values', () => {
    expect(formatCurrency('')).toBe('—');
    expect(formatCurrency(null)).toBe('—');
    expect(formatCurrency('abc')).toBe('—');
  });
});

describe('initials', () => {
  it('uses first and last word', () => {
    expect(initials('Asha Rao')).toBe('AR');
    expect(initials('  priya   k   sharma ')).toBe('PS');
  });

  it('handles single words and empty input', () => {
    expect(initials('splec')).toBe('S');
    expect(initials('')).toBe('?');
    expect(initials(undefined)).toBe('?');
  });
});

describe('safeRedirect', () => {
  it('only allows same-origin relative paths', () => {
    expect(safeRedirect('/projects?x=1')).toBe('/projects?x=1');
    expect(safeRedirect('//evil.com')).toBe('/dashboard');
    expect(safeRedirect('https://evil.com')).toBe('/dashboard');
    expect(safeRedirect(null)).toBe('/dashboard');
  });
});
