import { Prisma } from '@prisma/client';
import {
  addDaysIso,
  fiscalYearLabel,
  formatInvoiceNumber,
  type QuotationItem,
  type QuotationStatus,
  type TaxMode,
} from '@splec/shared';
import { zonedStartOfDay } from '../finance/finance.utils';
import { calculateGst } from '../finance/gst';

/** First number of a new quotation chain, e.g. QT/2026-27/0001 (fiscal year of the issue date). */
export function quotationNumberFor(
  prefix: string,
  issueDate: Date | string,
  fiscalYearStartMonth: number,
  seq: number,
): string {
  return formatInvoiceNumber(prefix, fiscalYearLabel(issueDate, fiscalYearStartMonth), seq);
}

/** Sent quotations past their validity read as EXPIRED, even before the status is persisted. */
export function effectiveQuotationStatus(
  status: QuotationStatus,
  validUntil: string,
  today: string,
): QuotationStatus {
  return status === 'SENT' && validUntil < today ? 'EXPIRED' : status;
}

/** A revision supersedes its predecessor once it has been sent (a draft revision does not). */
export function isSupersededBy(
  next: { status: QuotationStatus; deletedAt: Date | null } | null | undefined,
): boolean {
  return !!next && !next.deletedAt && next.status !== 'DRAFT';
}

/** Share links stop working at the end of the quotation's last valid day (company time zone). */
export function shareLinkExpiry(validUntil: string, timeZone: string): Date {
  return zonedStartOfDay(addDaysIso(validUntil, 1), timeZone);
}

/** Whole days between two YYYY-MM-DD dates (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Next version number for a chain, given every version ever created in it (deleted drafts included, so numbers never collide). */
export function nextVersionNumber(existingVersions: number[]): number {
  return Math.max(1, ...existingVersions) + 1;
}

/** Line rows + header totals using the same exact GST maths as invoices (so conversions match to the paisa). */
export function quotationItemRows(
  tenantId: string,
  quotationId: string,
  items: readonly QuotationItem[],
  taxMode: TaxMode,
) {
  const calc = calculateGst(items, taxMode);
  const rows: Prisma.QuotationItemCreateManyInput[] = items.map((it, i) => ({
    tenantId,
    quotationId,
    position: i,
    description: it.description,
    hsnSac: it.hsnSac ?? null,
    quantity: new Prisma.Decimal(String(it.quantity)),
    unitPrice: new Prisma.Decimal(String(it.unitPrice)),
    discountPercent: new Prisma.Decimal(String(it.discountPercent)),
    taxRate: new Prisma.Decimal(String(it.taxRate)),
    taxableAmount: calc.lines[i]!.taxableAmount,
    cgstAmount: calc.lines[i]!.cgstAmount,
    sgstAmount: calc.lines[i]!.sgstAmount,
    igstAmount: calc.lines[i]!.igstAmount,
    total: calc.lines[i]!.total,
  }));
  const totals = {
    subtotal: calc.subtotal,
    discountTotal: calc.discountTotal,
    taxableAmount: calc.taxableAmount,
    cgstTotal: calc.cgstTotal,
    sgstTotal: calc.sgstTotal,
    igstTotal: calc.igstTotal,
    taxTotal: calc.taxTotal,
    total: calc.total,
  };
  return { rows, totals };
}

type StoredLine = {
  description: string;
  hsnSac: string | null;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  discountPercent: Prisma.Decimal;
  taxRate: Prisma.Decimal;
};

/** Stored lines → validated line input (for revisions and invoice conversion). Values are ≤ 15 significant digits, so numbers are exact. */
export function toLineInput(it: StoredLine): QuotationItem {
  return {
    description: it.description,
    hsnSac: it.hsnSac,
    quantity: Number(it.quantity.toString()),
    unitPrice: Number(it.unitPrice.toString()),
    discountPercent: Number(it.discountPercent.toString()),
    taxRate: Number(it.taxRate.toString()),
  };
}
