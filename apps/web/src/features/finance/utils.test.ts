import { describe, expect, it } from 'vitest';
import { calculateInvoice } from '@splec/shared';
import { amountInWords, integerToIndianWords } from './utils';

describe('amountInWords (Indian numbering)', () => {
  it('uses lakh and crore groupings', () => {
    expect(integerToIndianWords(118000n)).toBe('One Lakh Eighteen Thousand');
    expect(integerToIndianWords(12345678n)).toBe('One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight');
    expect(integerToIndianWords(1000000000n)).toBe('One Hundred Crore');
  });

  it('includes paise and handles zero', () => {
    expect(amountInWords('107380.60')).toBe('Indian Rupees One Lakh Seven Thousand Three Hundred Eighty and Sixty Paise Only');
    expect(amountInWords('0.00')).toBe('Indian Rupees Zero Only');
    expect(amountInWords('15.05', 'USD')).toBe('US Dollars Fifteen and Five Cents Only');
  });
});

describe('calculateInvoice (shared, used for live totals)', () => {
  it('matches server rounding for intra-state lines', () => {
    const t = calculateInvoice(
      [
        { quantity: '2', unitPrice: '50000', discountPercent: '10', taxRate: '18' },
        { quantity: '1', unitPrice: '1000.50', discountPercent: '0', taxRate: '18' },
      ],
      'INTRA_STATE',
    );
    expect(t).toMatchObject({ taxableAmount: '91000.50', cgstTotal: '8190.05', sgstTotal: '8190.05', total: '107380.60' });
  });
});
