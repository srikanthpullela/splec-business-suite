import {
  calculateInvoice,
  fiscalYearLabel,
  quotationBaseNumber,
  quotationVersionNumber,
  type TaxMode,
} from '@splec/shared';
import {
  daysBetween,
  effectiveQuotationStatus,
  isSupersededBy,
  nextVersionNumber,
  quotationItemRows,
  quotationNumberFor,
  shareLinkExpiry,
  toLineInput,
} from './quotes.utils';
import { Prisma } from '@prisma/client';

describe('quotation numbering', () => {
  it('uses the fiscal year of the issue date with a 4-digit sequence', () => {
    expect(quotationNumberFor('QT', '2026-12-07', 4, 1)).toBe('QT/2026-27/0001');
    expect(quotationNumberFor('QT', '2027-03-31', 4, 42)).toBe('QT/2026-27/0042');
    expect(quotationNumberFor('QT', '2027-04-01', 4, 43)).toBe('QT/2027-28/0043');
    expect(quotationNumberFor('EST', '2026-12-07', 1, 12345)).toBe('EST/2026/12345');
    expect(quotationNumberFor('Q', new Date('2026-06-30T00:00:00Z'), 7, 7)).toBe(
      `Q/${fiscalYearLabel('2026-06-30', 7)}/0007`,
    );
  });

  it('suffixes revisions on the base number', () => {
    expect(quotationVersionNumber('QT/2026-27/0001', 1)).toBe('QT/2026-27/0001');
    expect(quotationVersionNumber('QT/2026-27/0001', 2)).toBe('QT/2026-27/0001-v2');
    expect(quotationBaseNumber('QT/2026-27/0001-v12')).toBe('QT/2026-27/0001');
    expect(quotationBaseNumber('QT-v/2026-27/0001')).toBe('QT-v/2026-27/0001');
    expect(nextVersionNumber([1])).toBe(2);
    // A deleted draft v2 still reserves its number, so the next revision is v3.
    expect(nextVersionNumber([1, 2])).toBe(3);
    expect(nextVersionNumber([])).toBe(2);
  });
});

describe('quotation lifecycle helpers', () => {
  it('reads sent quotations past validity as expired', () => {
    expect(effectiveQuotationStatus('SENT', '2026-12-06', '2026-12-07')).toBe('EXPIRED');
    expect(effectiveQuotationStatus('SENT', '2026-12-07', '2026-12-07')).toBe('SENT');
    expect(effectiveQuotationStatus('ACCEPTED', '2026-01-01', '2026-12-07')).toBe('ACCEPTED');
    expect(effectiveQuotationStatus('DRAFT', '2026-01-01', '2026-12-07')).toBe('DRAFT');
  });

  it('treats only a sent, non-deleted revision as superseding', () => {
    expect(isSupersededBy(null)).toBe(false);
    expect(isSupersededBy({ status: 'DRAFT', deletedAt: null })).toBe(false);
    expect(isSupersededBy({ status: 'SENT', deletedAt: null })).toBe(true);
    expect(isSupersededBy({ status: 'ACCEPTED', deletedAt: new Date() })).toBe(false);
  });

  it('expires share links at the end of the last valid day in the company time zone', () => {
    expect(shareLinkExpiry('2026-12-31', 'Asia/Kolkata').toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(shareLinkExpiry('2026-12-31', 'UTC').toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(daysBetween('2026-12-07', '2027-01-06')).toBe(30);
  });
});

describe('quotationItemRows', () => {
  const items = [
    {
      description: 'Design',
      hsnSac: '998314',
      quantity: 2,
      unitPrice: 50000,
      discountPercent: 10,
      taxRate: 18,
    },
    {
      description: 'Hosting',
      hsnSac: null,
      quantity: 0.333,
      unitPrice: 10.05,
      discountPercent: 0,
      taxRate: 12,
    },
  ];

  it.each<TaxMode>(['INTRA_STATE', 'INTER_STATE', 'EXPORT', 'NO_TAX'])(
    '%s totals equal the shared calculator',
    (mode) => {
      const { rows, totals } = quotationItemRows('t', 'q', items, mode);
      const shared = calculateInvoice(items, mode);
      expect(totals.total.toFixed(2)).toBe(shared.total);
      expect(totals.taxableAmount.toFixed(2)).toBe(shared.taxableAmount);
      expect(totals.cgstTotal.toFixed(2)).toBe(shared.cgstTotal);
      expect(totals.igstTotal.toFixed(2)).toBe(shared.igstTotal);
      expect(rows.map((r) => (r.total as Prisma.Decimal).toFixed(2))).toEqual(
        shared.lines.map((l) => l.total),
      );
      expect(rows[1]).toMatchObject({ position: 1, hsnSac: null });
    },
  );

  it('round-trips stored decimals back to line input exactly', () => {
    const stored = {
      description: 'x',
      hsnSac: null,
      quantity: new Prisma.Decimal('123456.789'),
      unitPrice: new Prisma.Decimal('999999999999.99'),
      discountPercent: new Prisma.Decimal('12.50'),
      taxRate: new Prisma.Decimal('0.25'),
    };
    expect(toLineInput(stored)).toEqual({
      description: 'x',
      hsnSac: null,
      quantity: 123456.789,
      unitPrice: 999999999999.99,
      discountPercent: 12.5,
      taxRate: 0.25,
    });
    expect(String(toLineInput(stored).unitPrice)).toBe('999999999999.99');
  });
});
