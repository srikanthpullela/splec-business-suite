import { Injectable } from '@nestjs/common';
import type { CompanyProfile, Prisma } from '@prisma/client';
import {
  EXPORT_NOTE,
  TAX_MODE_LABELS,
  documentPdfFilename,
  type PartySnapshot,
  type QuotationDocumentDto,
} from '@splec/shared';
import { money } from '../../../common/serialize';
import { Db } from '../../../core/db/db.service';
import { assertFound } from '../../../core/errors/app-errors';
import { buyerParty, sellerParty, todayIso } from '../../finance/finance.utils';
import { toQuotationDocumentDto } from '../quotes.mappers';
import { renderDocument, type PdfDocumentModel, type PdfLine } from './pdf-document';
import { formatDocDate, stateName } from './pdf-format';

export interface PdfFile {
  buffer: Buffer;
  /** e.g. "INV-2026-27-0001.pdf" */
  filename: string;
  number: string;
}

type InvoiceRow = Prisma.InvoiceGetPayload<{
  include: { client: true; project: { select: { code: true; name: true } }; items: true };
}>;

const placeOfSupply = (code: string | null) => (code ? `${stateName(code)} (${code})` : null);

function line(it: Prisma.InvoiceItemGetPayload<object> | Prisma.QuotationItemGetPayload<object>): PdfLine {
  return {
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

function compact<T>(values: (T | null | undefined | false | '')[]): T[] {
  return values.filter((v): v is T => !!v);
}

/** PDF model of an invoice — mirrors the invoice document in the web app. */
export function invoicePdfModel(inv: InvoiceRow, profile: CompanyProfile): PdfDocumentModel {
  const draft = inv.status === 'DRAFT';
  const cancelled = inv.status === 'CANCELLED';
  const number = draft ? 'DRAFT' : inv.number;
  const zeroRated = inv.taxMode === 'EXPORT' || inv.taxMode === 'NO_TAX';
  const seller = (inv.sellerSnapshot as unknown as PartySnapshot | null) ?? sellerParty(profile);
  const buyer = (inv.buyerSnapshot as unknown as PartySnapshot | null) ?? buyerParty(inv.client);
  const pos = placeOfSupply(inv.placeOfSupplyStateCode);
  return {
    documentTitle: zeroRated ? 'INVOICE' : 'TAX INVOICE',
    number,
    brand: { name: profile.displayName, color: profile.brandColor },
    meta: compact([
      { label: 'Invoice no.', value: number },
      { label: 'Invoice date', value: formatDocDate(inv.issueDate) },
      { label: 'Due date', value: formatDocDate(inv.dueDate) },
      pos && { label: 'Place of supply', value: pos },
      inv.project && { label: 'Project', value: inv.project.code },
    ]),
    seller,
    buyer,
    sellerLabel: 'From',
    buyerLabel: 'Bill to',
    taxMode: inv.taxMode,
    taxModeLabel: TAX_MODE_LABELS[inv.taxMode],
    currency: inv.currency,
    exportNote: inv.taxMode === 'EXPORT' ? EXPORT_NOTE : null,
    items: [...inv.items].sort((a, b) => a.position - b.position).map(line),
    totals: {
      subtotal: money(inv.subtotal)!,
      discountTotal: money(inv.discountTotal)!,
      taxableAmount: money(inv.taxableAmount)!,
      cgstTotal: money(inv.cgstTotal)!,
      sgstTotal: money(inv.sgstTotal)!,
      igstTotal: money(inv.igstTotal)!,
      total: money(inv.total)!,
    },
    afterTotal: compact([
      inv.amountPaid.greaterThan(0) && {
        label: 'Amount paid',
        amount: money(inv.amountPaid)!,
        negative: true,
      },
      !draft && !cancelled && { label: 'Balance due', amount: money(inv.balanceDue)!, strong: true },
    ]),
    statusNote:
      inv.status === 'PAID'
        ? { text: 'Paid in full — thank you.', tone: 'success' }
        : cancelled
          ? {
              text: `Cancelled${inv.cancelledAt ? ` on ${formatDocDate(inv.cancelledAt)}` : ''} — not payable.`,
              tone: 'danger',
            }
          : null,
    sections: [
      { title: 'Notes', text: inv.notes },
      { title: 'Terms & conditions', text: inv.terms },
    ],
    watermark: draft ? 'DRAFT' : cancelled ? 'CANCELLED' : null,
    footerNote: 'This is a computer-generated invoice and does not require a signature.',
    info: {
      title: `${zeroRated ? 'Invoice' : 'Tax invoice'} ${number}`,
      subject: `Invoice for ${buyer.name}`,
    },
  };
}

/** PDF model of a quotation — built from the same document DTO the app, public link and portal render. */
export function quotationPdfModel(
  doc: QuotationDocumentDto,
  profile: Pick<CompanyProfile, 'displayName' | 'brandColor'>,
): PdfDocumentModel {
  const pos = placeOfSupply(doc.placeOfSupplyStateCode);
  const decided = doc.respondedAt ? ` on ${formatDocDate(doc.respondedAt)}` : '';
  const by = doc.respondedByName ? ` by ${doc.respondedByName}` : '';
  let statusNote: PdfDocumentModel['statusNote'] = null;
  if (doc.status === 'ACCEPTED') statusNote = { text: `Accepted${by}${decided}.`, tone: 'success' };
  else if (doc.status === 'CONVERTED' && doc.respondedAt)
    statusNote = { text: `Accepted${by}${decided}.`, tone: 'success' };
  else if (doc.status === 'REJECTED')
    statusNote = {
      text: `Declined${by}${decided}${doc.rejectionReason ? ` — “${doc.rejectionReason}”` : '.'}`,
      tone: 'danger',
    };
  else if (doc.status === 'EXPIRED')
    statusNote = { text: `This quotation expired on ${formatDocDate(doc.validUntil)}.`, tone: 'muted' };
  return {
    documentTitle: 'QUOTATION',
    number: doc.number,
    subject: doc.title,
    brand: { name: profile.displayName, color: profile.brandColor },
    meta: compact([
      { label: 'Quotation no.', value: doc.number },
      { label: 'Date', value: formatDocDate(doc.issueDate) },
      { label: 'Valid until', value: formatDocDate(doc.validUntil) },
      doc.version > 1 && { label: 'Version', value: `v${doc.version}` },
      pos && { label: 'Place of supply', value: pos },
    ]),
    seller: doc.seller,
    buyer: doc.buyer,
    sellerLabel: 'From',
    buyerLabel: 'Prepared for',
    taxMode: doc.taxMode,
    taxModeLabel: TAX_MODE_LABELS[doc.taxMode],
    currency: doc.currency,
    exportNote: doc.exportNote,
    introduction: doc.introduction,
    items: doc.items,
    totals: doc,
    statusNote,
    sections: [
      { title: 'Payment terms', text: doc.paymentTerms },
      { title: 'Delivery timeline', text: doc.deliveryTimeline },
      { title: 'Notes', text: doc.notes },
      { title: 'Terms & conditions', text: doc.terms },
    ],
    watermark: doc.status === 'DRAFT' ? 'DRAFT' : null,
    footerNote: 'This is a computer-generated quotation and does not require a signature.',
    info: { title: `Quotation ${doc.number}`, subject: doc.title },
  };
}

/**
 * Server-side PDFs (pdfmake, generated in memory) for invoices and quotations. Callers pass the tenant
 * explicitly so the service also works for public share links and the client portal; RLS still applies.
 */
@Injectable()
export class PdfService {
  constructor(private readonly db: Db) {}

  async invoice(tenantId: string, invoiceId: string): Promise<PdfFile> {
    const { model, number } = await this.db.tenant(
      async (tx) => {
        const inv = assertFound(
          await tx.invoice.findFirst({
            where: { id: invoiceId, tenantId },
            include: {
              client: true,
              project: { select: { code: true, name: true } },
              items: { orderBy: { position: 'asc' } },
            },
          }),
          'Invoice',
        );
        const profile = assertFound(
          await tx.companyProfile.findUnique({ where: { tenantId } }),
          'Company profile',
        );
        return { model: invoicePdfModel(inv, profile), number: inv.number };
      },
      { tenantId },
    );
    return { buffer: await renderDocument(model), filename: documentPdfFilename(number), number };
  }

  async quotation(tenantId: string, quotationId: string): Promise<PdfFile> {
    const { model, number } = await this.db.tenant(
      async (tx) => {
        const q = assertFound(
          await tx.quotation.findFirst({
            where: { id: quotationId, tenantId, deletedAt: null },
            include: { client: true, items: { orderBy: { position: 'asc' } } },
          }),
          'Quotation',
        );
        const profile = assertFound(
          await tx.companyProfile.findUnique({ where: { tenantId } }),
          'Company profile',
        );
        const doc = toQuotationDocumentDto(q, profile, todayIso(profile.timezone));
        return { model: quotationPdfModel(doc, profile), number: q.number };
      },
      { tenantId },
    );
    return { buffer: await renderDocument(model), filename: documentPdfFilename(number), number };
  }
}
