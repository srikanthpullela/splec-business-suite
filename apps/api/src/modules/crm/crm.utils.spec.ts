import { BadRequestException } from '@nestjs/common';
import {
  POSITION_GAP,
  assertPipelineInvariant,
  conversionRate,
  defaultLeadTitle,
  lastMonthKeys,
  monthKey,
  normaliseName,
  positionBetween,
  stateCodeFromGstin,
  stateNameForCode,
} from './crm.utils';

describe('crm utils', () => {
  describe('positionBetween', () => {
    it('handles empty columns and the edges', () => {
      expect(positionBetween(undefined, undefined)).toBe(POSITION_GAP);
      expect(positionBetween(undefined, 100)).toBe(100 - POSITION_GAP);
      expect(positionBetween(100, undefined)).toBe(100 + POSITION_GAP);
    });
    it('returns the midpoint between neighbours', () => {
      expect(positionBetween(1, 2)).toBe(1.5);
    });
    it('signals renumbering when the gap is exhausted', () => {
      expect(positionBetween(1, 1 + 1e-9)).toBeNull();
      expect(positionBetween(5, 5)).toBeNull();
    });
  });

  describe('assertPipelineInvariant', () => {
    it('accepts a pipeline with open, won and lost stages', () => {
      expect(() => assertPipelineInvariant(['OPEN', 'OPEN', 'WON', 'LOST'])).not.toThrow();
    });
    it('rejects a pipeline missing a stage type', () => {
      expect(() => assertPipelineInvariant(['OPEN', 'WON'])).toThrow(BadRequestException);
      expect(() => assertPipelineInvariant(['WON', 'LOST'])).toThrow(/open/);
    });
  });

  it('derives the state code from a GSTIN', () => {
    expect(stateCodeFromGstin('36AABCS1429B1Z5')).toBe('36');
    expect(stateCodeFromGstin('99AABCS1429B1Z5')).toBeNull();
    expect(stateCodeFromGstin(null)).toBeNull();
    expect(stateNameForCode('36')).toBe('Telangana');
  });

  it('computes the conversion rate over closed leads', () => {
    expect(conversionRate(0, 0)).toBe(0);
    expect(conversionRate(1, 2)).toBe(33.3);
    expect(conversionRate(3, 0)).toBe(100);
  });

  it('buckets months in the company timezone', () => {
    // 31 Dec 2026 20:00 UTC is already 1 Jan 2027 in India.
    const d = new Date('2026-12-31T20:00:00Z');
    expect(monthKey(d, 'UTC')).toBe('2026-12');
    expect(monthKey(d, 'Asia/Kolkata')).toBe('2027-01');
    expect(lastMonthKeys(new Date('2026-03-15T00:00:00Z'), 'UTC', 6)).toEqual([
      '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03',
    ]);
  });

  it('builds default lead titles and normalises names', () => {
    expect(defaultLeadTitle({ contactName: 'Asha', companyName: 'Acme', interestedServices: ['Web app'] })).toBe('Acme — Web app');
    expect(defaultLeadTitle({ contactName: 'Asha', companyName: null })).toBe('Asha');
    expect(normaliseName('  Acme   Corp ')).toBe('acme corp');
  });
});
