import { describe, expect, it } from 'vitest';
import { presetRange, todayIn } from './period';

describe('dashboard period presets', () => {
  it('computes month, rolling 30 days, quarter and year ranges', () => {
    expect(presetRange('month', '2026-05-17')).toEqual({ from: '2026-05-01', to: '2026-05-17' });
    expect(presetRange('30d', '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' });
    expect(presetRange('quarter', '2026-08-09')).toEqual({ from: '2026-07-01', to: '2026-08-09' });
    expect(presetRange('year', '2026-12-31')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('uses the company timezone for "today"', () => {
    expect(todayIn('Asia/Kolkata', new Date('2026-01-31T20:00:00Z'))).toBe('2026-02-01');
  });
});
