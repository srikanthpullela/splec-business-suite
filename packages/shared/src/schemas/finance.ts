import { z } from 'zod';
import { attachmentIdsSchema, type AttachmentDto } from './attachments';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  TAX_MODES,
  type ExpenseCategory,
  type ExpenseStatus,
  type InvoiceStatus,
  type PaymentGateway,
  type PaymentMethod,
  type PaymentStatus,
  type TaxMode,
} from '../enums';
import type { MemberRef } from '../types';
import { listQuerySchema, moneySchema, optionalDate, optionalText, uuidSchema } from './common';

// ───────────────────────────── Constants ─────────────────────────────

/** GST slabs accepted on invoice lines (percent). */
export const GST_RATES = [0, 0.1, 0.25, 3, 5, 12, 18, 28] as const;
export type GstRate = (typeof GST_RATES)[number];
export const DEFAULT_GST_RATE: GstRate = 18;
export const EXPORT_NOTE = 'Supply meant for export';
export const FINANCE_DISCLAIMER = 'Management figures for decision support — not audited accounts.';

// ───────────────────────────── Schemas ─────────────────────────────

const isoDate = z.iso.date();
/** Treats "" (empty form select) as null. */
const emptyToNull = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? null : v), schema.optional().nullable());
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const parts = v.split(',').map((s) => s.trim()).filter(Boolean);
      for (const p of parts) {
        if (!(values as readonly string[]).includes(p)) {
          ctx.addIssue({ code: 'custom', message: `Invalid value "${p}"` });
          return z.NEVER;
        }
      }
      return parts as T[number][];
    });

const decimals = (n: number, dp: number) => Math.abs(Math.round(n * 10 ** dp) - n * 10 ** dp) < 1e-6;

export const invoiceItemSchema = z.object({
  description: z.string().trim().min(1, 'Description is required').max(500),
  hsnSac: optionalText(20),
  quantity: z.coerce
    .number()
    .finite()
    .positive('Quantity must be greater than 0')
    .max(1_000_000_000)
    .refine((n) => decimals(n, 3), 'Quantity supports at most 3 decimals'),
  unitPrice: moneySchema,
  discountPercent: z.coerce
    .number()
    .finite()
    .min(0)
    .max(100)
    .refine((n) => decimals(n, 2), 'Discount supports at most 2 decimals')
    .default(0),
  taxRate: z.coerce
    .number()
    .refine((n) => (GST_RATES as readonly number[]).includes(n), `GST rate must be one of ${GST_RATES.join(', ')}`)
    .default(DEFAULT_GST_RATE),
});
export type InvoiceItemInput = z.input<typeof invoiceItemSchema>;
export type InvoiceItem = z.output<typeof invoiceItemSchema>;

const invoiceBase = {
  clientId: uuidSchema,
  projectId: uuidSchema.optional().nullable(),
  issueDate: isoDate.optional(),
  dueDate: isoDate.optional(),
  /** Omit to auto-derive from company/client place of supply. */
  taxMode: z.enum(TAX_MODES).optional().nullable(),
  placeOfSupplyStateCode: z
    .string()
    .trim()
    .regex(/^\d{2}$/, 'Use the 2-digit GST state code')
    .optional()
    .nullable(),
  notes: optionalText(4000),
  terms: optionalText(4000),
  items: z.array(invoiceItemSchema).max(200).default([]),
};

export const createInvoiceSchema = z
  .object(invoiceBase)
  .refine((v) => !v.issueDate || !v.dueDate || v.dueDate >= v.issueDate, { message: 'Due date cannot be before the issue date', path: ['dueDate'] });
export type CreateInvoiceInput = z.output<typeof createInvoiceSchema>;
export type CreateInvoiceForm = z.input<typeof createInvoiceSchema>;

export const updateInvoiceSchema = z
  .object({ ...invoiceBase, clientId: uuidSchema.optional(), items: z.array(invoiceItemSchema).max(200).optional() })
  .refine((v) => !v.issueDate || !v.dueDate || v.dueDate >= v.issueDate, { message: 'Due date cannot be before the issue date', path: ['dueDate'] });
export type UpdateInvoiceInput = z.output<typeof updateInvoiceSchema>;

export const invoiceListQuerySchema = listQuerySchema.extend({
  status: csv(INVOICE_STATUSES as unknown as readonly [InvoiceStatus, ...InvoiceStatus[]]),
  clientId: uuidSchema.optional(),
  projectId: uuidSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type InvoiceListQuery = z.output<typeof invoiceListQuerySchema>;

export const recordPaymentSchema = z.object({
  invoiceId: uuidSchema,
  amount: moneySchema.refine((n) => n > 0, 'Amount must be greater than 0'),
  method: z.enum(PAYMENT_METHODS).default('BANK_TRANSFER'),
  receivedAt: z.union([isoDate, z.iso.datetime({ offset: true })]).optional(),
  reference: optionalText(200),
  notes: optionalText(2000),
});
export type RecordPaymentInput = z.output<typeof recordPaymentSchema>;
export type RecordPaymentForm = z.input<typeof recordPaymentSchema>;

export const refundSchema = z.object({ reason: optionalText(500) });
export type RefundInput = z.output<typeof refundSchema>;

export const paymentListQuerySchema = listQuerySchema.extend({
  invoiceId: uuidSchema.optional(),
  clientId: uuidSchema.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type PaymentListQuery = z.output<typeof paymentListQuerySchema>;

export const createExpenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string().trim().min(1, 'Description is required').max(500),
  vendor: optionalText(200),
  /** Total amount spent (including any tax). */
  amount: moneySchema.refine((n) => n > 0, 'Amount must be greater than 0'),
  /** Tax portion included in `amount` (e.g. GST input). */
  taxAmount: moneySchema.default(0),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  expenseDate: isoDate,
  projectId: emptyToNull(uuidSchema),
  paymentMethod: emptyToNull(z.enum(PAYMENT_METHODS)),
  isRecurring: z.boolean().default(false),
  notes: optionalText(2000),
  /** Receipts uploaded while filling in the form. */
  attachmentIds: attachmentIdsSchema,
});
export type CreateExpenseInput = z.output<typeof createExpenseSchema>;
export type CreateExpenseForm = z.input<typeof createExpenseSchema>;

export const updateExpenseSchema = createExpenseSchema.omit({ attachmentIds: true }).partial();
export type UpdateExpenseInput = z.output<typeof updateExpenseSchema>;

export const expenseListQuerySchema = listQuerySchema.extend({
  category: csv(EXPENSE_CATEGORIES as unknown as readonly [ExpenseCategory, ...ExpenseCategory[]]),
  status: csv(EXPENSE_STATUSES as unknown as readonly [ExpenseStatus, ...ExpenseStatus[]]),
  projectId: uuidSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type ExpenseListQuery = z.output<typeof expenseListQuerySchema>;

export const rejectExpenseSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(500) });
export type RejectExpenseInput = z.output<typeof rejectExpenseSchema>;

export const financeSummaryQuerySchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });
export type FinanceSummaryQuery = z.output<typeof financeSummaryQuerySchema>;

// ───────────────────────────── DTOs ─────────────────────────────

export interface PartySnapshot {
  name: string;
  legalName: string | null;
  gstin: string | null;
  pan: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  postalCode: string | null;
  country: string;
  email: string | null;
  phone: string | null;
}

export interface InvoiceListDto {
  id: string;
  number: string;
  status: InvoiceStatus;
  /** True when unpaid and past due date (even before the hourly sweep flips the status). */
  isOverdue: boolean;
  clientId: string;
  clientName: string;
  projectId: string | null;
  projectName: string | null;
  issueDate: string;
  dueDate: string;
  currency: string;
  taxMode: TaxMode;
  total: string;
  amountPaid: string;
  balanceDue: string;
  issuedAt: string | null;
  createdAt: string;
}

export interface InvoiceItemDto {
  id: string;
  position: number;
  description: string;
  hsnSac: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  total: string;
}

export interface PaymentDto {
  id: string;
  receiptNumber: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  clientId: string | null;
  clientName: string | null;
  amount: string;
  currency: string;
  method: PaymentMethod;
  status: PaymentStatus;
  gateway: PaymentGateway;
  reference: string | null;
  notes: string | null;
  receivedAt: string;
  createdAt: string;
}

export interface InvoiceDetailDto extends InvoiceListDto {
  placeOfSupplyStateCode: string | null;
  subtotal: string;
  discountTotal: string;
  taxableAmount: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  taxTotal: string;
  notes: string | null;
  terms: string | null;
  exportNote: string | null;
  /** Snapshot at issue time; live company profile for drafts. */
  seller: PartySnapshot;
  /** Snapshot at issue time; live client details for drafts. */
  buyer: PartySnapshot;
  client: { id: string; name: string; email: string | null; gstin: string | null; stateCode: string | null; country: string; paymentTermsDays: number };
  project: { id: string; code: string; name: string } | null;
  items: InvoiceItemDto[];
  payments: PaymentDto[];
  cancelledAt: string | null;
  updatedAt: string;
}

export interface InvoiceStatsDto {
  currency: string;
  byStatus: Record<InvoiceStatus, { count: number; total: string; balanceDue: string }>;
  outstanding: string;
  outstandingCount: number;
  overdue: string;
  overdueCount: number;
  paidThisMonth: string;
  draftCount: number;
}

export interface NextInvoiceNumberDto {
  number: string;
  fiscalYear: string;
  /** Seller GST state code (company profile) used to derive the tax mode. */
  sellerStateCode: string | null;
  currency: string;
  gstin: string | null;
}

export interface ExpenseDto {
  id: string;
  category: ExpenseCategory;
  description: string;
  vendor: string | null;
  amount: string;
  taxAmount: string;
  currency: string;
  expenseDate: string;
  projectId: string | null;
  projectName: string | null;
  paymentMethod: PaymentMethod | null;
  status: ExpenseStatus;
  /** Reason given when the expense was rejected (cleared on re-approval). */
  rejectionReason: string | null;
  isRecurring: boolean;
  notes: string | null;
  createdBy: MemberRef | null;
  approvedBy: MemberRef | null;
  approvedAt: string | null;
  /** Receipts and screenshots, oldest first. */
  attachments: AttachmentDto[];
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseSummaryDto {
  currency: string;
  total: string;
  count: number;
  byCategory: { category: ExpenseCategory; amount: string; count: number }[];
  byStatus: { status: ExpenseStatus; amount: string; count: number }[];
}

export interface AgingBucket {
  key: 'current' | '1_30' | '31_60' | '61_90' | '90_plus';
  label: string;
  amount: string;
  count: number;
}

export interface FinanceSummaryDto {
  currency: string;
  from: string;
  to: string;
  invoicedRevenue: string;
  collected: string;
  outstandingReceivables: string;
  outstandingCount: number;
  overdueAmount: string;
  overdueCount: number;
  expenses: string;
  netCash: string;
  monthly: { month: string; label: string; invoiced: string; collected: string; expenses: string }[];
  expensesByCategory: { category: ExpenseCategory; amount: string; count: number }[];
  revenueByClient: { clientId: string; clientName: string; invoiced: string; collected: string; outstanding: string }[];
  projectProfitability: {
    projectId: string;
    code: string;
    name: string;
    clientName: string | null;
    contractValue: string | null;
    budget: string | null;
    invoiced: string;
    collected: string;
    directExpenses: string;
    grossProfit: string;
    /** Direct expenses as % of budget (null when no budget). */
    budgetUsedPercent: number | null;
  }[];
  agingBuckets: AgingBucket[];
  disclaimer: string;
}

// ───────────────────────────── GST calculation (pure, exact) ─────────────────────────────

type Num = number | string;

/**
 * Parses a decimal number/string into a BigInt scaled by 10^scale, rounding half-up beyond `scale`.
 * Avoids binary floating point entirely: `"0.1"` → 1n at scale 1.
 */
export function toScaledInt(value: Num, scale: number): bigint {
  let s = typeof value === 'number' ? numberToPlain(value) : String(value).trim();
  if (s === '' || s === '-') s = '0';
  if (!/^-?\d*(\.\d*)?$/.test(s)) throw new Error(`Invalid decimal "${value}"`);
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  const [intPart = '0', frac = ''] = s.split('.');
  const kept = (frac + '0'.repeat(scale)).slice(0, scale);
  let n = BigInt((intPart || '0') + kept);
  const next = frac.charAt(scale);
  if (next && next >= '5') n += 1n;
  return neg ? -n : n;
}

function numberToPlain(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Invalid number ${n}`);
  const s = String(n);
  if (!/e/i.test(s)) return s;
  return n.toFixed(20).replace(/0+$/, '').replace(/\.$/, '');
}

/** Integer division rounding half-up (away from zero for .5) for non-negative operands. */
function divRound(num: bigint, den: bigint): bigint {
  if (num < 0n) return -divRound(-num, den);
  return (num * 2n + den) / (2n * den);
}

/** Paise (BigInt) → "1234.56". */
export function paiseToString(p: bigint): string {
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const rupees = abs / 100n;
  const paise = abs % 100n;
  return `${neg ? '-' : ''}${rupees}.${paise.toString().padStart(2, '0')}`;
}

export interface CalcLineInput {
  quantity: Num;
  unitPrice: Num;
  discountPercent?: Num | null;
  taxRate?: Num | null;
}

export interface CalcLine {
  /** quantity × unitPrice */
  gross: string;
  discount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  taxAmount: string;
  total: string;
}

export interface InvoiceTotals {
  lines: CalcLine[];
  subtotal: string;
  discountTotal: string;
  taxableAmount: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  taxTotal: string;
  total: string;
}

/**
 * Computes GST invoice totals with exact integer-paise arithmetic.
 * Per line (each component rounded half-up to the paisa):
 *   gross   = qty × price
 *   taxable = qty × price × (1 − discount% / 100)
 *   INTRA_STATE: CGST = SGST = taxable × rate/2 %   ·   INTER_STATE: IGST = taxable × rate %
 *   EXPORT / NO_TAX: no GST
 * Invoice totals are the sums of the rounded line components; total = taxable + tax.
 */
export function calculateInvoice(items: readonly CalcLineInput[], taxMode: TaxMode): InvoiceTotals {
  const sum = { gross: 0n, discount: 0n, taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n };
  const lines: CalcLine[] = items.map((it) => {
    const qtyMilli = toScaledInt(it.quantity, 3);
    const pricePaise = toScaledInt(it.unitPrice, 2);
    const discBp = toScaledInt(it.discountPercent ?? 0, 2); // hundredths of a percent
    const rateBp = toScaledInt(it.taxRate ?? DEFAULT_GST_RATE, 2);
    const gross = divRound(qtyMilli * pricePaise, 1000n);
    const taxable = divRound(qtyMilli * pricePaise * (10_000n - discBp), 1000n * 10_000n);
    const discount = gross - taxable;
    let cgst = 0n;
    let sgst = 0n;
    let igst = 0n;
    if (taxMode === 'INTRA_STATE') {
      cgst = divRound(taxable * rateBp, 20_000n);
      sgst = cgst;
    } else if (taxMode === 'INTER_STATE') {
      igst = divRound(taxable * rateBp, 10_000n);
    }
    const tax = cgst + sgst + igst;
    sum.gross += gross;
    sum.discount += discount;
    sum.taxable += taxable;
    sum.cgst += cgst;
    sum.sgst += sgst;
    sum.igst += igst;
    return {
      gross: paiseToString(gross),
      discount: paiseToString(discount),
      taxableAmount: paiseToString(taxable),
      cgstAmount: paiseToString(cgst),
      sgstAmount: paiseToString(sgst),
      igstAmount: paiseToString(igst),
      taxAmount: paiseToString(tax),
      total: paiseToString(taxable + tax),
    };
  });
  const tax = sum.cgst + sum.sgst + sum.igst;
  return {
    lines,
    subtotal: paiseToString(sum.gross),
    discountTotal: paiseToString(sum.discount),
    taxableAmount: paiseToString(sum.taxable),
    cgstTotal: paiseToString(sum.cgst),
    sgstTotal: paiseToString(sum.sgst),
    igstTotal: paiseToString(sum.igst),
    taxTotal: paiseToString(tax),
    total: paiseToString(sum.taxable + tax),
  };
}

/**
 * Derives the GST treatment: foreign client → EXPORT; same state as the seller → INTRA_STATE;
 * otherwise INTER_STATE. Unknown seller/buyer state defaults to INTRA_STATE only when both are unknown.
 */
export function deriveTaxMode(p: { sellerStateCode?: string | null; placeOfSupplyStateCode?: string | null; clientCountry?: string | null }): TaxMode {
  const country = (p.clientCountry ?? 'IN').trim().toUpperCase();
  if (country && country !== 'IN' && country !== 'INDIA') return 'EXPORT';
  const seller = p.sellerStateCode?.trim() || null;
  const pos = p.placeOfSupplyStateCode?.trim() || null;
  if (!seller && !pos) return 'INTRA_STATE';
  return seller === pos ? 'INTRA_STATE' : 'INTER_STATE';
}

export const TAX_MODE_LABELS: Record<TaxMode, string> = {
  INTRA_STATE: 'Intra-state: CGST + SGST',
  INTER_STATE: 'Inter-state: IGST',
  EXPORT: 'Export (zero-rated)',
  NO_TAX: 'No tax',
};

/** Fiscal-year label for a date: April start → "2026-27"; January start → "2026". */
export function fiscalYearLabel(date: string | Date, startMonth = 4): string {
  const d = typeof date === 'string' ? new Date(date.length === 10 ? `${date}T00:00:00Z` : date) : date;
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  if (startMonth <= 1) return String(y);
  const startYear = m >= startMonth ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** `${prefix}/${FY}/${seq padded to 4}` e.g. INV/2026-27/0001. */
export function formatInvoiceNumber(prefix: string, fiscalYear: string, seq: number): string {
  return `${prefix}/${fiscalYear}/${String(seq).padStart(4, '0')}`;
}

/** Adds days to a YYYY-MM-DD date string (UTC-safe). */
export function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
