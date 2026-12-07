import { Prisma } from '@prisma/client';
import { DEFAULT_GST_RATE, fiscalYearLabel, formatInvoiceNumber, type TaxMode } from '@splec/shared';

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;
type Num = number | string | Dec;

export interface GstLineInput {
  quantity: Num;
  unitPrice: Num;
  discountPercent?: Num | null;
  taxRate?: Num | null;
}

export interface GstLine {
  gross: Dec;
  discount: Dec;
  taxableAmount: Dec;
  cgstAmount: Dec;
  sgstAmount: Dec;
  igstAmount: Dec;
  taxAmount: Dec;
  total: Dec;
}

export interface GstTotals {
  lines: GstLine[];
  subtotal: Dec;
  discountTotal: Dec;
  taxableAmount: Dec;
  cgstTotal: Dec;
  sgstTotal: Dec;
  igstTotal: Dec;
  taxTotal: Dec;
  total: Dec;
}

/** Round half-up to 2 dp (paise). */
export const round2 = (d: Dec): Dec => d.toDecimalPlaces(2, D.ROUND_HALF_UP);

const dec = (v: Num | null | undefined, fallback: number): Dec => new D(v === null || v === undefined || v === '' ? fallback : typeof v === 'number' ? String(v) : v);

/**
 * Server-side GST calculation using Prisma.Decimal (exact decimal arithmetic).
 * Mirrors `calculateInvoice` in @splec/shared (integer paise) — gst.spec.ts asserts both agree,
 * so the web editor's live preview always equals what the server stores.
 */
export function calculateGst(items: readonly GstLineInput[], taxMode: TaxMode): GstTotals {
  const zero = new D(0);
  const t = { gross: zero, discount: zero, taxable: zero, cgst: zero, sgst: zero, igst: zero };
  const lines = items.map((it) => {
    const qty = dec(it.quantity, 0).toDecimalPlaces(3, D.ROUND_HALF_UP);
    const price = dec(it.unitPrice, 0).toDecimalPlaces(2, D.ROUND_HALF_UP);
    const disc = dec(it.discountPercent, 0).toDecimalPlaces(2, D.ROUND_HALF_UP);
    const rate = dec(it.taxRate, DEFAULT_GST_RATE).toDecimalPlaces(2, D.ROUND_HALF_UP);
    const raw = qty.mul(price);
    const gross = round2(raw);
    const taxable = round2(raw.mul(new D(100).sub(disc)).div(100));
    const discount = gross.sub(taxable);
    let cgst = zero;
    let sgst = zero;
    let igst = zero;
    if (taxMode === 'INTRA_STATE') {
      cgst = round2(taxable.mul(rate).div(200));
      sgst = cgst;
    } else if (taxMode === 'INTER_STATE') {
      igst = round2(taxable.mul(rate).div(100));
    }
    const tax = cgst.add(sgst).add(igst);
    t.gross = t.gross.add(gross);
    t.discount = t.discount.add(discount);
    t.taxable = t.taxable.add(taxable);
    t.cgst = t.cgst.add(cgst);
    t.sgst = t.sgst.add(sgst);
    t.igst = t.igst.add(igst);
    return { gross, discount, taxableAmount: taxable, cgstAmount: cgst, sgstAmount: sgst, igstAmount: igst, taxAmount: tax, total: taxable.add(tax) };
  });
  const tax = t.cgst.add(t.sgst).add(t.igst);
  return {
    lines,
    subtotal: t.gross,
    discountTotal: t.discount,
    taxableAmount: t.taxable,
    cgstTotal: t.cgst,
    sgstTotal: t.sgst,
    igstTotal: t.igst,
    taxTotal: tax,
    total: t.taxable.add(tax),
  };
}

/** Real invoice number for a sequence value, e.g. INV/2026-27/0001. */
export function invoiceNumberFor(prefix: string, issueDate: Date | string, fiscalYearStartMonth: number, seq: number): string {
  return formatInvoiceNumber(prefix, fiscalYearLabel(issueDate, fiscalYearStartMonth), seq);
}
