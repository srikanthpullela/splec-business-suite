import { z } from 'zod';
import { TAX_MODES, type InvoiceStatus, type TaxMode } from '../enums';
import type { MemberRef } from '../types';
import { emailSchema } from './auth';
import { listQuerySchema, optionalText, uuidSchema } from './common';
import { invoiceItemSchema, type InvoiceItemDto, type PartySnapshot } from './finance';

// Zod schemas & DTOs for the quotes module (quotations & proposals, document PDFs and emails).
// Shared by API validation and web forms.

// ───────────────────────────── Constants & helpers ─────────────────────────────

/** Mirrors the Prisma `QuotationStatus` enum. */
export const QUOTATION_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED'] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

/** Statuses a client can see (share link / client portal). Drafts are internal. */
export const CLIENT_VISIBLE_QUOTATION_STATUSES = [
  'SENT',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
  'CONVERTED',
] as const satisfies readonly QuotationStatus[];

/** Default validity of a new quotation (days after the issue date). */
export const DEFAULT_QUOTATION_VALIDITY_DAYS = 30;

export const QUOTATION_SORT_FIELDS = [
  'number',
  'title',
  'issueDate',
  'validUntil',
  'total',
  'status',
  'createdAt',
  'updatedAt',
] as const;

/** Base number of a quotation chain: "QT/2026-27/0001-v3" → "QT/2026-27/0001". */
export function quotationBaseNumber(number: string): string {
  return number.replace(/-v\d+$/, '');
}

/** Number of a revision: version 1 keeps the base number, later versions get a "-v{n}" suffix. */
export function quotationVersionNumber(baseNumber: string, version: number): string {
  return version <= 1 ? baseNumber : `${baseNumber}-v${version}`;
}

/** "INV/2026-27/0001" → "INV-2026-27-0001.pdf" (safe for Content-Disposition and file systems). */
export function documentPdfFilename(number: string): string {
  const base =
    number
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-|-$/g, '') || 'document';
  return `${base}.pdf`;
}

// ───────────────────────────── Schemas ─────────────────────────────

const isoDate = z.iso.date();
/** Treats "" (empty form select) as null. */
const emptyToNull = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? null : v), schema.optional().nullable());
const stateCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{2}$/, 'Use the 2-digit GST state code');

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const parts = v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        if (!(values as readonly string[]).includes(p)) {
          ctx.addIssue({ code: 'custom', message: `Invalid value "${p}"` });
          return z.NEVER;
        }
      }
      return parts as T[number][];
    });

/** Quotation lines use exactly the invoice line rules (GST slabs, 3-dp quantities, 2-dp prices). */
export const quotationItemSchema = invoiceItemSchema;
export type QuotationItemInput = z.input<typeof quotationItemSchema>;
export type QuotationItem = z.output<typeof quotationItemSchema>;

const quotationFields = {
  title: z.string().trim().min(2, 'Give the quotation a title').max(160),
  clientId: uuidSchema,
  leadId: emptyToNull(uuidSchema),
  projectId: emptyToNull(uuidSchema),
  issueDate: isoDate.optional(),
  /** Defaults to the issue date + 30 days. */
  validUntil: isoDate.optional(),
  /** Omit to auto-derive from company/client place of supply (same rules as invoices). */
  taxMode: z.enum(TAX_MODES).optional().nullable(),
  placeOfSupplyStateCode: stateCodeSchema.optional().nullable(),
  paymentTerms: optionalText(2000),
  deliveryTimeline: optionalText(2000),
  introduction: optionalText(5000),
  notes: optionalText(4000),
  terms: optionalText(4000),
  items: z.array(quotationItemSchema).max(200).default([]),
};

const validityInOrder = (v: { issueDate?: string; validUntil?: string }) =>
  !v.issueDate || !v.validUntil || v.validUntil >= v.issueDate;
const validityMessage = { message: 'Valid-until date cannot be before the issue date', path: ['validUntil'] };

export const createQuotationSchema = z.object(quotationFields).refine(validityInOrder, validityMessage);
export type CreateQuotationInput = z.output<typeof createQuotationSchema>;
export type CreateQuotationForm = z.input<typeof createQuotationSchema>;

/** Draft edits. Omitted fields keep their value; `items` replaces all lines when present. */
export const updateQuotationSchema = z
  .object({
    ...quotationFields,
    title: quotationFields.title.optional(),
    clientId: uuidSchema.optional(),
    items: z.array(quotationItemSchema).max(200).optional(),
  })
  .refine(validityInOrder, validityMessage);
export type UpdateQuotationInput = z.output<typeof updateQuotationSchema>;

export const quotationListQuerySchema = listQuerySchema.extend({
  status: csv(QUOTATION_STATUSES),
  clientId: uuidSchema.optional(),
  leadId: uuidSchema.optional(),
  projectId: uuidSchema.optional(),
  /** Issue date range (inclusive). */
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type QuotationListQuery = z.output<typeof quotationListQuerySchema>;

/** Email a document (quotation or invoice) to the client. `to` defaults to the client's primary contact / email. */
export const emailDocumentSchema = z.object({
  to: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), emailSchema.optional()),
  message: optionalText(2000),
});
export type EmailDocumentInput = z.output<typeof emailDocumentSchema>;

export const sendQuotationSchema = emailDocumentSchema;
export type SendQuotationInput = EmailDocumentInput;

/** Staff records a decision the client made offline (email, call, signed copy). */
export const markQuotationSchema = z.object({
  decision: z.enum(['ACCEPTED', 'REJECTED']),
  reason: optionalText(1000),
});
export type MarkQuotationInput = z.output<typeof markQuotationSchema>;

/** Client decision via the public share link (or the client portal). */
export const respondQuotationSchema = z.object({
  decision: z.enum(['ACCEPT', 'REJECT']),
  name: z.string().trim().min(2, 'Enter your full name').max(120),
  reason: optionalText(1000),
});
export type RespondQuotationInput = z.output<typeof respondQuotationSchema>;
export type QuotationDecision = RespondQuotationInput['decision'];

/** `force` converts a sent (not yet accepted) quotation, e.g. when the client approved by phone. */
export const convertQuotationSchema = z.object({ force: z.boolean().default(false) });
export type ConvertQuotationInput = z.output<typeof convertQuotationSchema>;

// ───────────────────────────── DTOs ─────────────────────────────

export type QuotationItemDto = InvoiceItemDto;
/** Line as shown on documents (no internal ids). */
export type QuotationDocumentItemDto = Omit<InvoiceItemDto, 'id'>;

/**
 * Outcome of an email attempt: SENT went out over SMTP; NOT_CONFIGURED (no SMTP) and NO_RECIPIENT mean nothing
 * was sent (share the link instead); FAILED means generating or handing over the email failed.
 */
export type DocumentEmailStatus = 'SENT' | 'NOT_CONFIGURED' | 'NO_RECIPIENT' | 'FAILED';

export interface QuotationListDto {
  id: string;
  number: string;
  title: string;
  /** Effective status: sent quotations past their validity read as EXPIRED. */
  status: QuotationStatus;
  version: number;
  /** A newer version of this quotation has been sent to the client. */
  isSuperseded: boolean;
  clientId: string;
  clientName: string;
  leadId: string | null;
  projectId: string | null;
  projectName: string | null;
  issueDate: string;
  validUntil: string;
  currency: string;
  taxMode: TaxMode;
  /** Value before tax. */
  taxableAmount: string;
  total: string;
  sentAt: string | null;
  respondedAt: string | null;
  convertedInvoiceId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The document itself — rendered identically in the app, on the public link, in the portal and in the PDF. */
export interface QuotationDocumentDto {
  number: string;
  title: string;
  status: QuotationStatus;
  version: number;
  issueDate: string;
  validUntil: string;
  currency: string;
  taxMode: TaxMode;
  placeOfSupplyStateCode: string | null;
  subtotal: string;
  discountTotal: string;
  taxableAmount: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  taxTotal: string;
  total: string;
  introduction: string | null;
  paymentTerms: string | null;
  deliveryTimeline: string | null;
  notes: string | null;
  terms: string | null;
  exportNote: string | null;
  /** Snapshot taken when sent; live company profile for drafts. */
  seller: PartySnapshot;
  /** Snapshot taken when sent; live client details for drafts. */
  buyer: PartySnapshot;
  items: QuotationDocumentItemDto[];
  sentAt: string | null;
  respondedAt: string | null;
  respondedByName: string | null;
  rejectionReason: string | null;
}

export interface QuotationVersionDto {
  id: string;
  number: string;
  version: number;
  status: QuotationStatus;
  total: string;
  issueDate: string;
  sentAt: string | null;
  createdAt: string;
}

export interface QuotationShareLinkDto {
  /** Full public URL — only returned to users who can share quotations. */
  url: string | null;
  /** Not revoked and not expired. */
  active: boolean;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
}

export interface QuotationDetailDto extends QuotationListDto, QuotationDocumentDto {
  items: QuotationItemDto[];
  client: {
    id: string;
    name: string;
    email: string | null;
    gstin: string | null;
    stateCode: string | null;
    country: string;
    primaryContact: { name: string; email: string | null } | null;
  };
  lead: { id: string; title: string } | null;
  project: { id: string; code: string; name: string } | null;
  previousVersionId: string | null;
  /** Newer revision (draft or sent), if any. */
  nextVersion: { id: string; number: string; version: number; status: QuotationStatus } | null;
  /** Whole revision chain, oldest first (includes this quotation). */
  versions: QuotationVersionDto[];
  shareLink: QuotationShareLinkDto | null;
  convertedInvoice: { id: string; number: string; status: InvoiceStatus; total: string } | null;
  /** Address used when sending without an explicit recipient (primary contact, else client email). */
  defaultRecipient: string | null;
  createdBy: MemberRef | null;
}

export interface QuotationStatsDto {
  currency: string;
  /** Current versions only (superseded revisions are not double-counted). */
  byStatus: Record<QuotationStatus, { count: number; total: string }>;
  /** Total of sent quotations awaiting a decision. */
  openValue: string;
  openCount: number;
  /** (accepted + converted) ÷ (accepted + converted + rejected + expired); null until something was decided. */
  acceptanceRate: number | null;
  decidedCount: number;
  /** Sent quotations whose validity ends within the next 7 days. */
  expiringThisWeek: number;
  expiringThisWeekValue: string;
}

export interface NextQuotationNumberDto {
  number: string;
  fiscalYear: string;
  /** Seller GST state code (company profile) used to derive the tax mode. */
  sellerStateCode: string | null;
  currency: string;
  gstin: string | null;
  defaultValidityDays: number;
}

export interface SendQuotationResultDto {
  /** Public approval link (`/q/<token>`). */
  shareUrl: string;
  emailSent: boolean;
  emailStatus: DocumentEmailStatus;
  recipient: string | null;
  quotation: QuotationDetailDto;
}

export interface QuotationShareLinkResultDto {
  shareUrl: string;
  shareLink: QuotationShareLinkDto;
}

export interface EmailDocumentResultDto {
  emailSent: boolean;
  emailStatus: DocumentEmailStatus;
  recipient: string | null;
}

export interface QuotationInvoiceConversionDto {
  /** False when the quotation had already been converted (idempotent). */
  created: boolean;
  invoice: { id: string; number: string; status: InvoiceStatus; total: string; currency: string };
  quotation: QuotationDetailDto;
}

export interface QuotationProjectConversionDto {
  /** False when the quotation was already linked to a project (idempotent). */
  created: boolean;
  project: { id: string; code: string; name: string };
  quotation: QuotationDetailDto;
}

/** Company branding shown on public documents. */
export interface DocumentBrandingDto {
  displayName: string;
  legalName: string | null;
  logoUrl: string | null;
  brandColor: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
}

/** `GET /public/quotes/:token` — what the client sees on the approval page. */
export interface PublicQuotationDto {
  company: DocumentBrandingDto;
  quotation: QuotationDocumentDto;
  /** Sent, within validity and not superseded — the client may accept or decline. */
  canRespond: boolean;
  /** A newer version has been sent; this one can no longer be accepted. */
  superseded: boolean;
}

/** Client portal list item (exported service for the portal module). */
export interface ClientQuotationSummaryDto {
  id: string;
  number: string;
  title: string;
  status: QuotationStatus;
  version: number;
  issueDate: string;
  validUntil: string;
  currency: string;
  total: string;
  sentAt: string | null;
  respondedAt: string | null;
  canRespond: boolean;
}

/** Client portal detail (exported service for the portal module). */
export interface ClientQuotationDetailDto {
  id: string;
  company: DocumentBrandingDto;
  quotation: QuotationDocumentDto;
  canRespond: boolean;
  superseded: boolean;
}
