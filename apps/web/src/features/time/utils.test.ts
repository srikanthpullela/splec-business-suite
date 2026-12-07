import { describe, expect, it } from 'vitest';
import { hoursLabel, isIsoDate, reportPresetRange, toCsv, weekRangeLabel } from './utils';

describe('reportPresetRange', () => {
  const today = '2026-12-09'; // Wednesday
  it('resolves weeks from Monday and months from the 1st', () => {
    expect(reportPresetRange('this_week', today)).toEqual({ from: '2026-12-07', to: today });
    expect(reportPresetRange('last_week', today)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(reportPresetRange('this_month', today)).toEqual({ from: '2026-12-01', to: today });
    expect(reportPresetRange('last_month', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(reportPresetRange('last_30', today)).toEqual({ from: '2026-11-10', to: today });
  });

  it('handles the January → December year boundary', () => {
    expect(reportPresetRange('last_month', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('toCsv', () => {
  it('quotes separators and neutralises formula-like text without touching numbers', () => {
    const csv = toCsv(
      ['Name', 'Hours', 'Note'],
      [
        ['=HYPERLINK("x")', 1.5, 'a, b'],
        ['Asha', -2, '-1.25'],
        ['@cmd', null, 'say "hi"'],
      ],
    );
    expect(csv.split('\r\n')).toEqual([
      'Name,Hours,Note',
      `"'=HYPERLINK(""x"")",1.5,"a, b"`,
      'Asha,-2,-1.25',
      `'@cmd,,"say ""hi"""`,
    ]);
  });
});

describe('labels', () => {
  it('validates real calendar dates from the URL', () => {
    expect(isIsoDate('2025-03-03')).toBe(true);
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2025-02-30')).toBe(false);
    expect(isIsoDate('2025-3-3')).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });

  it('formats week ranges and decimal hours', () => {
    expect(weekRangeLabel('2025-03-03')).toBe('3 – 9 Mar 2025');
    expect(weekRangeLabel('2025-03-31')).toBe('31 Mar – 6 Apr 2025');
    expect(weekRangeLabel('2026-12-28')).toBe('28 Dec 2026 – 3 Jan 2027');
    expect(hoursLabel(90)).toBe('1.5h');
    expect(hoursLabel(125)).toBe('2.1h');
    expect(hoursLabel(0)).toBe('0h');
  });
});
