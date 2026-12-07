import type { CompanyProfile, Prisma } from '@prisma/client';
import {
  EXPORT_NOTE,
  type DocumentBrandingDto,
  type PartySnapshot,
  type QuotationDocumentDto,
  type QuotationItemDto,
  type QuotationListDto,
  type QuotationStatus,
} from '@splec/shared';
import { dateOnly, money } from '../../common/serialize';
import { buyerParty, sellerParty } from '../finance/finance.utils';
import { effectiveQuotationStatus, isSupersededBy } from './quotes.utils';

export const nextVersionSelect = {
  select: { id: true, number: true, version: true, status: true, deletedAt: true },
} as const;

export const quotationListInclude = {
  client: { select: { name: true } },
  project: { select: { name: true } },
  nextVersion: nextVersionSelect,
} satisfies Prisma.QuotationInclude;

export type QuotationListRow = Prisma.QuotationGetPayload<{ include: typeof quotationListInclude }>;

/** Quotations that are the client-facing version of their chain (no newer *sent* revision). */
export const notSupersededWhere: Prisma.QuotationWhereInput = {
  OR: [
    { nextVersion: { is: null } },
    { nextVersion: { is: { OR: [{ status: 'DRAFT' }, { deletedAt: { not: null } }] } } },
  ],
};

export function toQuotationListDto(q: QuotationListRow, today: string): QuotationListDto {
  return {
    id: q.id,
    number: q.number,
    title: q.title,
    status: effectiveQuotationStatus(q.status, dateOnly(q.validUntil)!, today),
    version: q.version,
    isSuperseded: isSupersededBy(q.nextVersion),
    clientId: q.clientId,
    clientName: q.client.name,
    leadId: q.leadId,
    projectId: q.projectId,
    projectName: q.project?.name ?? null,
    issueDate: dateOnly(q.issueDate)!,
    validUntil: dateOnly(q.validUntil)!,
    currency: q.currency,
    taxMode: q.taxMode,
    taxableAmount: money(q.taxableAmount)!,
    total: money(q.total)!,
    sentAt: q.sentAt?.toISOString() ?? null,
    respondedAt: q.respondedAt?.toISOString() ?? null,
    convertedInvoiceId: q.convertedInvoiceId,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
  };
}

export function toQuotationItemDto(it: Prisma.QuotationItemGetPayload<object>): QuotationItemDto {
  return {
    id: it.id,
    position: it.position,
    description: it.description,
    hsnSac: it.hsnSac,
    quantity: it.quantity.toString(),
    unitPrice: money(it.unitPrice)!,
    discountPercent: it.discountPercent.toString(),
    taxRate: it.taxRate.toString(),
    taxableAmount: money(it.taxableAmount)!,
    cgstAmount: money(it.cgstAmount)!,
    sgstAmount: money(it.sgstAmount)!,
    igstAmount: money(it.igstAmount)!,
    total: money(it.total)!,
  };
}

type ClientParty = Parameters<typeof buyerParty>[0];

export type QuotationDocumentRow = Prisma.QuotationGetPayload<{ include: { items: true } }> & {
  client: ClientParty;
};

/** The document as the client sees it. Sent quotations use the frozen seller/buyer snapshots. */
/** Document with line ids (in-app views). */
export type QuotationDocumentWithIds = Omit<QuotationDocumentDto, 'items'> & { items: QuotationItemDto[] };

export function toQuotationDocumentDto(
  q: QuotationDocumentRow,
  profile: CompanyProfile,
  today: string,
): QuotationDocumentWithIds {
  const seller = (q.sellerSnapshot as unknown as PartySnapshot | null) ?? sellerParty(profile);
  const buyer = (q.buyerSnapshot as unknown as PartySnapshot | null) ?? buyerParty(q.client);
  return {
    number: q.number,
    title: q.title,
    status: effectiveQuotationStatus(q.status as QuotationStatus, dateOnly(q.validUntil)!, today),
    version: q.version,
    issueDate: dateOnly(q.issueDate)!,
    validUntil: dateOnly(q.validUntil)!,
    currency: q.currency,
    taxMode: q.taxMode,
    placeOfSupplyStateCode: q.placeOfSupplyStateCode,
    subtotal: money(q.subtotal)!,
    discountTotal: money(q.discountTotal)!,
    taxableAmount: money(q.taxableAmount)!,
    cgstTotal: money(q.cgstTotal)!,
    sgstTotal: money(q.sgstTotal)!,
    igstTotal: money(q.igstTotal)!,
    taxTotal: money(q.taxTotal)!,
    total: money(q.total)!,
    introduction: q.introduction,
    paymentTerms: q.paymentTerms,
    deliveryTimeline: q.deliveryTimeline,
    notes: q.notes,
    terms: q.terms,
    exportNote: q.taxMode === 'EXPORT' ? EXPORT_NOTE : null,
    seller,
    buyer,
    items: [...q.items].sort((a, b) => a.position - b.position).map(toQuotationItemDto),
    sentAt: q.sentAt?.toISOString() ?? null,
    respondedAt: q.respondedAt?.toISOString() ?? null,
    respondedByName: q.respondedByName,
    rejectionReason: q.rejectionReason,
  };
}

/** Same document without internal line ids (public link / client portal). */
export function toPublicDocument(doc: QuotationDocumentWithIds): QuotationDocumentDto {
  return { ...doc, items: doc.items.map(({ id: _id, ...line }) => line) };
}

export function toBrandingDto(p: CompanyProfile): DocumentBrandingDto {
  return {
    displayName: p.displayName,
    legalName: p.legalName,
    logoUrl: p.logoUrl,
    brandColor: p.brandColor,
    email: p.email,
    phone: p.phone,
    website: p.website,
  };
}
