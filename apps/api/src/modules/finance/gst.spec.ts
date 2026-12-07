import { Prisma } from '@prisma/client';
import { calculateInvoice, deriveTaxMode, fiscalYearLabel, toScaledInt, type TaxMode } from '@splec/shared';
import { calculateGst, invoiceNumberFor } from './gst';

const s = (d: Prisma.Decimal) => d.toFixed(2);

describe('calculateGst', () => {
  it('intra-state splits GST equally into CGST and SGST', () => {
    const r = calculateGst([{ quantity: 1, unitPrice: '100000', taxRate: 18 }], 'INTRA_STATE');
    expect(s(r.taxableAmount)).toBe('100000.00');
    expect(s(r.cgstTotal)).toBe('9000.00');
    expect(s(r.sgstTotal)).toBe('9000.00');
    expect(s(r.igstTotal)).toBe('0.00');
    expect(s(r.taxTotal)).toBe('18000.00');
    expect(s(r.total)).toBe('118000.00');
  });

  it('inter-state charges IGST only', () => {
    const r = calculateGst([{ quantity: 2, unitPrice: '2500.50', taxRate: 12 }], 'INTER_STATE');
    expect(s(r.subtotal)).toBe('5001.00');
    expect(s(r.igstTotal)).toBe('600.12');
    expect(s(r.cgstTotal)).toBe('0.00');
    expect(s(r.total)).toBe('5601.12');
  });

  it.each<TaxMode>(['EXPORT', 'NO_TAX'])('%s has zero GST', (mode) => {
    const r = calculateGst([{ quantity: 3, unitPrice: 999.99, taxRate: 18 }], mode);
    expect(s(r.taxTotal)).toBe('0.00');
    expect(s(r.total)).toBe('2999.97');
  });

  it('applies per-line discounts before tax', () => {
    const r = calculateGst(
      [
        { quantity: 10, unitPrice: 1000, discountPercent: 10, taxRate: 18 },
        { quantity: 1, unitPrice: 500, discountPercent: 0, taxRate: 5 },
      ],
      'INTER_STATE',
    );
    expect(s(r.subtotal)).toBe('10500.00');
    expect(s(r.discountTotal)).toBe('1000.00');
    expect(s(r.taxableAmount)).toBe('9500.00');
    expect(s(r.igstTotal)).toBe('1645.00'); // 9000×18% + 500×5%
    expect(s(r.total)).toBe('11145.00');
  });

  it('rounds each component half-up to the paisa', () => {
    // 0.333 × 10.05 = 3.34665 → 3.35 ; CGST 9% of 3.35 = 0.3015 → 0.30
    const r = calculateGst([{ quantity: '0.333', unitPrice: '10.05', taxRate: 18 }], 'INTRA_STATE');
    expect(s(r.lines[0].gross)).toBe('3.35');
    expect(s(r.lines[0].cgstAmount)).toBe('0.30');
    // 0.5 paisa boundary: 1 × 0.25 at 18% intra → CGST 0.0225 → 0.02 ; at 0.1% IGST of 5 → 0.005 → 0.01
    expect(s(calculateGst([{ quantity: 1, unitPrice: '0.25', taxRate: 18 }], 'INTRA_STATE').cgstTotal)).toBe('0.02');
    expect(s(calculateGst([{ quantity: 1, unitPrice: 5, taxRate: 0.1 }], 'INTER_STATE').igstTotal)).toBe('0.01');
    // discount producing half paisa: 1 × 0.15 × (1 − 50%) = 0.075 → 0.08
    expect(s(calculateGst([{ quantity: 1, unitPrice: '0.15', discountPercent: 50, taxRate: 0 }], 'NO_TAX').taxableAmount)).toBe('0.08');
  });

  it('avoids floating point errors (0.1 + 0.2 style)', () => {
    const r = calculateGst(
      [
        { quantity: 1, unitPrice: 0.1, taxRate: 0 },
        { quantity: 1, unitPrice: 0.2, taxRate: 0 },
      ],
      'NO_TAX',
    );
    expect(s(r.total)).toBe('0.30');
  });

  it('sums rounded line components (totals equal sum of lines)', () => {
    const items = Array.from({ length: 7 }, () => ({ quantity: '1', unitPrice: '0.07', taxRate: 18 }));
    const r = calculateGst(items, 'INTRA_STATE');
    // each line CGST 0.0063 → 0.01
    expect(s(r.cgstTotal)).toBe('0.07');
    expect(s(r.total)).toBe(s(r.taxableAmount.add(r.taxTotal)));
  });

  it('defaults to 18% GST when rate omitted', () => {
    expect(s(calculateGst([{ quantity: 1, unitPrice: 100 }], 'INTER_STATE').igstTotal)).toBe('18.00');
  });

  it('matches the shared integer-paise calculateInvoice on randomised inputs', () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const rates = [0, 0.1, 0.25, 3, 5, 12, 18, 28];
    const modes: TaxMode[] = ['INTRA_STATE', 'INTER_STATE', 'EXPORT', 'NO_TAX'];
    for (let i = 0; i < 500; i++) {
      const items = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => ({
        quantity: (Math.floor(rnd() * 100_000) / 1000 + 0.001).toFixed(3),
        unitPrice: (Math.floor(rnd() * 10_000_000) / 100).toFixed(2),
        discountPercent: (Math.floor(rnd() * 10_000) / 100).toFixed(2),
        taxRate: rates[Math.floor(rnd() * rates.length)],
      }));
      const mode = modes[i % modes.length];
      const a = calculateGst(items, mode);
      const b = calculateInvoice(items, mode);
      expect({ sub: s(a.subtotal), disc: s(a.discountTotal), tx: s(a.taxableAmount), c: s(a.cgstTotal), g: s(a.sgstTotal), i: s(a.igstTotal), t: s(a.total) }).toEqual({
        sub: b.subtotal,
        disc: b.discountTotal,
        tx: b.taxableAmount,
        c: b.cgstTotal,
        g: b.sgstTotal,
        i: b.igstTotal,
        t: b.total,
      });
    }
  });
});

describe('shared helpers', () => {
  it('toScaledInt parses decimals exactly with half-up rounding', () => {
    expect(toScaledInt('1.005', 2)).toBe(101n);
    expect(toScaledInt(0.1, 2)).toBe(10n);
    expect(toScaledInt('12', 3)).toBe(12000n);
    expect(toScaledInt(1e-7, 2)).toBe(0n);
  });

  it('deriveTaxMode picks intra / inter / export', () => {
    expect(deriveTaxMode({ sellerStateCode: '36', placeOfSupplyStateCode: '36', clientCountry: 'IN' })).toBe('INTRA_STATE');
    expect(deriveTaxMode({ sellerStateCode: '36', placeOfSupplyStateCode: '29', clientCountry: 'IN' })).toBe('INTER_STATE');
    expect(deriveTaxMode({ sellerStateCode: '36', placeOfSupplyStateCode: '36', clientCountry: 'US' })).toBe('EXPORT');
    expect(deriveTaxMode({ sellerStateCode: '36', placeOfSupplyStateCode: null })).toBe('INTER_STATE');
  });
});

describe('fiscal year numbering', () => {
  it('April-start fiscal years', () => {
    expect(fiscalYearLabel('2026-04-01', 4)).toBe('2026-27');
    expect(fiscalYearLabel('2027-03-31', 4)).toBe('2026-27');
    expect(fiscalYearLabel('2026-03-31', 4)).toBe('2025-26');
    expect(fiscalYearLabel('2099-12-01', 4)).toBe('2099-00');
  });

  it('calendar fiscal years and other start months', () => {
    expect(fiscalYearLabel('2026-12-31', 1)).toBe('2026');
    expect(fiscalYearLabel('2026-06-30', 7)).toBe('2025-26');
    expect(fiscalYearLabel('2026-07-01', 7)).toBe('2026-27');
  });

  it('formats invoice numbers with zero-padded sequence', () => {
    expect(invoiceNumberFor('INV', '2026-12-07', 4, 1)).toBe('INV/2026-27/0001');
    expect(invoiceNumberFor('SD', new Date('2027-02-01T00:00:00Z'), 4, 12345)).toBe('SD/2026-27/12345');
  });
});
