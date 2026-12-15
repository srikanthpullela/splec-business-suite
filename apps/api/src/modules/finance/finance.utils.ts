import type { Prisma } from '@prisma/client';
import type { ExpenseDto, InvoiceItemDto, InvoiceListDto, MemberRef, PartySnapshot, PaymentDto } from '@splec/shared';
import { dateOnly, money } from '../../common/serialize';
import type { AuthContext } from '../../core/context/request-context';
import { attachmentListSelect, attachmentOrder, toAttachmentDto } from '../attachments/attachment-links';

export const OPEN_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] as const;

/** Today's date (YYYY-MM-DD) in the given IANA time zone. */
export function todayIso(timeZone = 'Asia/Kolkata', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** YYYY-MM (month bucket) of an instant in the given time zone. */
export function monthKey(d: Date, timeZone = 'Asia/Kolkata'): string {
  return todayIso(timeZone, d).slice(0, 7);
}

/** UTC instant of local midnight for a YYYY-MM-DD date in `timeZone`. */
export function zonedStartOfDay(date: string, timeZone = 'Asia/Kolkata'): Date {
  const guess = new Date(`${date}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(guess);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}

/** @db.Date value for a YYYY-MM-DD string. */
export const dbDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type ProfileLike = {
  displayName: string;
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
};

export function sellerParty(p: ProfileLike): PartySnapshot {
  return {
    name: p.legalName || p.displayName,
    legalName: p.legalName,
    gstin: p.gstin,
    pan: p.pan,
    addressLine1: p.addressLine1,
    addressLine2: p.addressLine2,
    city: p.city,
    state: p.state,
    stateCode: p.stateCode,
    postalCode: p.postalCode,
    country: p.country,
    email: p.email,
    phone: p.phone,
  };
}

type ClientLike = Omit<ProfileLike, 'displayName' | 'legalName'> & { name: string };

export function buyerParty(c: ClientLike): PartySnapshot {
  return {
    name: c.name,
    legalName: null,
    gstin: c.gstin,
    pan: c.pan,
    addressLine1: c.addressLine1,
    addressLine2: c.addressLine2,
    city: c.city,
    state: c.state,
    stateCode: c.stateCode,
    postalCode: c.postalCode,
    country: c.country,
    email: c.email,
    phone: c.phone,
  };
}

export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: { client: { select: { name: true } }; project: { select: { name: true } } } }>;

export function isInvoiceOverdue(inv: { status: string; dueDate: Date }, today: string): boolean {
  return (OPEN_INVOICE_STATUSES as readonly string[]).includes(inv.status) && dateOnly(inv.dueDate)! < today;
}

export function toInvoiceListDto(inv: InvoiceRow, today: string): InvoiceListDto {
  return {
    id: inv.id,
    number: inv.number,
    status: inv.status,
    isOverdue: isInvoiceOverdue(inv, today),
    clientId: inv.clientId,
    clientName: inv.client.name,
    projectId: inv.projectId,
    projectName: inv.project?.name ?? null,
    issueDate: dateOnly(inv.issueDate)!,
    dueDate: dateOnly(inv.dueDate)!,
    currency: inv.currency,
    taxMode: inv.taxMode,
    total: money(inv.total)!,
    amountPaid: money(inv.amountPaid)!,
    balanceDue: money(inv.balanceDue)!,
    issuedAt: inv.issuedAt?.toISOString() ?? null,
    createdAt: inv.createdAt.toISOString(),
  };
}

export function toInvoiceItemDto(it: Prisma.InvoiceItemGetPayload<object>): InvoiceItemDto {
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

export type PaymentRow = Prisma.PaymentGetPayload<{ include: { invoice: { select: { number: true } }; client: { select: { name: true } } } }>;

export function toPaymentDto(p: PaymentRow): PaymentDto {
  return {
    id: p.id,
    receiptNumber: p.receiptNumber,
    invoiceId: p.invoiceId,
    invoiceNumber: p.invoice?.number ?? null,
    clientId: p.clientId,
    clientName: p.client?.name ?? null,
    amount: money(p.amount)!,
    currency: p.currency,
    method: p.method,
    status: p.status,
    gateway: p.gateway,
    reference: p.reference,
    notes: p.notes,
    receivedAt: p.receivedAt.toISOString(),
    createdAt: p.createdAt.toISOString(),
  };
}

export const paymentInclude = { invoice: { select: { number: true } }, client: { select: { name: true } } } as const;
export const invoiceListInclude = { client: { select: { name: true } }, project: { select: { name: true } } } as const;

export const expenseInclude = {
  project: { select: { name: true } },
  attachments: { select: attachmentListSelect, orderBy: attachmentOrder },
} satisfies Prisma.ExpenseInclude;
export type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

export function toExpenseDto(e: ExpenseRow, members: Map<string, MemberRef>, auth: AuthContext): ExpenseDto {
  // Approved and paid expenses keep their receipts: only the owner may remove them.
  const unlocked = (e.status !== 'APPROVED' && e.status !== 'PAID') || auth.isOwner;
  const rights = { manage: auth.permissions.has('expenses.update') && unlocked, own: unlocked };
  return {
    id: e.id,
    category: e.category,
    description: e.description,
    vendor: e.vendor,
    amount: money(e.amount)!,
    taxAmount: money(e.taxAmount)!,
    currency: e.currency,
    expenseDate: dateOnly(e.expenseDate)!,
    projectId: e.projectId,
    projectName: e.project?.name ?? null,
    paymentMethod: e.paymentMethod,
    status: e.status,
    rejectionReason: e.rejectionReason,
    isRecurring: e.isRecurring,
    notes: e.notes,
    createdBy: (e.createdById && members.get(e.createdById)) || null,
    approvedBy: (e.approvedById && members.get(e.approvedById)) || null,
    approvedAt: e.approvedAt?.toISOString() ?? null,
    attachments: e.attachments.map((a) => toAttachmentDto(auth, a, rights)),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}
