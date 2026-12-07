import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type InvoiceStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  EXPORT_NOTE,
  INVOICE_STATUSES,
  addDaysIso,
  deriveTaxMode,
  fiscalYearLabel,
  formatInvoiceNumber,
  type CreateInvoiceInput,
  type InvoiceDetailDto,
  type InvoiceItem,
  type InvoiceListDto,
  type InvoiceListQuery,
  type InvoiceStatsDto,
  type NextInvoiceNumberDto,
  type Paginated,
  type PartySnapshot,
  type TaxMode,
  type UpdateInvoiceInput,
} from '@splec/shared';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import {
  OPEN_INVOICE_STATUSES,
  buyerParty,
  dbDate,
  invoiceListInclude,
  paymentInclude,
  sellerParty,
  toInvoiceItemDto,
  toInvoiceListDto,
  toPaymentDto,
  todayIso,
  zonedStartOfDay,
} from './finance.utils';
import { calculateGst } from './gst';

const SORTABLE = ['number', 'issueDate', 'dueDate', 'total', 'balanceDue', 'status', 'createdAt'] as const;
const badRequest = (message: string, code = 'VALIDATION_ERROR') => new BadRequestException({ message, code });

@Injectable()
export class InvoicesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  async profile(tx: Tx, tenantId: string) {
    return assertFound(await tx.companyProfile.findUnique({ where: { tenantId } }), 'Company profile');
  }

  list(q: InvoiceListQuery): Promise<Paginated<InvoiceListDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const profile = await this.profile(tx, auth.tenantId!);
      const today = todayIso(profile.timezone);
      const where = this.listWhere(auth.tenantId!, q, today);
      const [rows, total] = await Promise.all([
        tx.invoice.findMany({
          where,
          include: invoiceListInclude,
          orderBy: [orderBy(q.sort, SORTABLE, { issueDate: 'desc' }), { createdAt: 'desc' }],
          ...pageArgs(q),
        }),
        tx.invoice.count({ where }),
      ]);
      return paginated(
        rows.map((r) => toInvoiceListDto(r, today)),
        total,
        q,
      );
    });
  }

  private listWhere(tenantId: string, q: InvoiceListQuery, today: string): Prisma.InvoiceWhereInput {
    const and: Prisma.InvoiceWhereInput[] = [{ tenantId }];
    if (q.q) {
      and.push({ OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { client: { name: { contains: q.q, mode: 'insensitive' } } }] });
    }
    if (q.status?.length) {
      const or: Prisma.InvoiceWhereInput[] = [{ status: { in: q.status } }];
      // OVERDUE also matches unpaid invoices past due that the hourly sweep hasn't flipped yet.
      if (q.status.includes('OVERDUE')) or.push({ status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: dbDate(today) } });
      and.push({ OR: or });
    }
    if (q.clientId) and.push({ clientId: q.clientId });
    if (q.projectId) and.push({ projectId: q.projectId });
    if (q.from) and.push({ issueDate: { gte: dbDate(q.from) } });
    if (q.to) and.push({ issueDate: { lte: dbDate(q.to) } });
    return { AND: and };
  }

  stats(): Promise<InvoiceStatsDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      const groups = await tx.invoice.groupBy({ by: ['status'], where: { tenantId }, _count: { _all: true }, _sum: { total: true, balanceDue: true } });
      const byStatus = Object.fromEntries(INVOICE_STATUSES.map((s) => [s, { count: 0, total: '0.00', balanceDue: '0.00' }])) as InvoiceStatsDto['byStatus'];
      let outstanding = new Prisma.Decimal(0);
      let outstandingCount = 0;
      for (const g of groups) {
        byStatus[g.status] = { count: g._count._all, total: money(g._sum.total ?? 0)!, balanceDue: money(g._sum.balanceDue ?? 0)! };
        if ((OPEN_INVOICE_STATUSES as readonly string[]).includes(g.status)) {
          outstanding = outstanding.add(g._sum.balanceDue ?? 0);
          outstandingCount += g._count._all;
        }
      }
      const overdue = await tx.invoice.aggregate({
        where: { tenantId, OR: [{ status: 'OVERDUE' }, { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: dbDate(today) } }] },
        _count: { _all: true },
        _sum: { balanceDue: true },
      });
      const monthStart = `${today.slice(0, 7)}-01`;
      const paid = await tx.payment.aggregate({
        where: { tenantId, status: 'SUCCEEDED', receivedAt: { gte: zonedStartOfDay(monthStart, profile.timezone) } },
        _sum: { amount: true },
      });
      return {
        currency: profile.currency,
        byStatus,
        outstanding: money(outstanding)!,
        outstandingCount,
        overdue: money(overdue._sum.balanceDue ?? 0)!,
        overdueCount: overdue._count._all,
        paidThisMonth: money(paid._sum.amount ?? 0)!,
        draftCount: byStatus.DRAFT.count,
      };
    });
  }

  nextNumber(): Promise<NextInvoiceNumberDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const p = await this.profile(tx, auth.tenantId!);
      const fy = fiscalYearLabel(todayIso(p.timezone), p.fiscalYearStartMonth);
      return { number: formatInvoiceNumber(p.invoicePrefix, fy, p.invoiceNextNumber), fiscalYear: fy, sellerStateCode: p.stateCode, currency: p.currency, gstin: p.gstin };
    });
  }

  get(id: string): Promise<InvoiceDetailDto> {
    return this.db.tenant((tx) => this.detail(tx, id));
  }

  private async detail(tx: Tx, id: string): Promise<InvoiceDetailDto> {
    const auth = requireAuth();
    const inv = assertFound(
      await tx.invoice.findFirst({
        where: { id, tenantId: auth.tenantId! },
        include: {
          client: true,
          project: { select: { id: true, code: true, name: true } },
          items: { orderBy: { position: 'asc' } },
          payments: { include: paymentInclude, orderBy: { receivedAt: 'asc' } },
        },
      }),
      'Invoice',
    );
    const profile = await this.profile(tx, auth.tenantId!);
    const today = todayIso(profile.timezone);
    const seller = (inv.sellerSnapshot as unknown as PartySnapshot | null) ?? sellerParty(profile);
    const buyer = (inv.buyerSnapshot as unknown as PartySnapshot | null) ?? buyerParty(inv.client);
    return {
      ...toInvoiceListDto({ ...inv, client: { name: inv.client.name }, project: inv.project ? { name: inv.project.name } : null }, today),
      placeOfSupplyStateCode: inv.placeOfSupplyStateCode,
      subtotal: money(inv.subtotal)!,
      discountTotal: money(inv.discountTotal)!,
      taxableAmount: money(inv.taxableAmount)!,
      cgstTotal: money(inv.cgstTotal)!,
      sgstTotal: money(inv.sgstTotal)!,
      igstTotal: money(inv.igstTotal)!,
      taxTotal: money(inv.taxTotal)!,
      notes: inv.notes,
      terms: inv.terms,
      exportNote: inv.taxMode === 'EXPORT' ? EXPORT_NOTE : null,
      seller,
      buyer,
      client: {
        id: inv.client.id,
        name: inv.client.name,
        email: inv.client.email,
        gstin: inv.client.gstin,
        stateCode: inv.client.stateCode,
        country: inv.client.country,
        paymentTermsDays: inv.client.paymentTermsDays,
      },
      project: inv.project,
      items: inv.items.map(toInvoiceItemDto),
      payments: inv.payments.map(toPaymentDto),
      cancelledAt: inv.cancelledAt?.toISOString() ?? null,
      updatedAt: inv.updatedAt.toISOString(),
    };
  }

  private async loadClient(tx: Tx, tenantId: string, clientId: string) {
    const client = await tx.client.findFirst({ where: { id: clientId, tenantId, deletedAt: null } });
    if (!client) throw badRequest('Client not found', 'INVALID_CLIENT');
    return client;
  }

  private async checkProject(tx: Tx, tenantId: string, projectId: string | null | undefined, clientId: string) {
    if (!projectId) return;
    const project = await tx.project.findFirst({ where: { id: projectId, tenantId, deletedAt: null } });
    if (!project) throw badRequest('Project not found', 'INVALID_PROJECT');
    if (project.clientId && project.clientId !== clientId) throw badRequest('Project belongs to a different client', 'INVALID_PROJECT');
  }

  private itemRows(tenantId: string, invoiceId: string, items: InvoiceItem[], taxMode: TaxMode) {
    const calc = calculateGst(items, taxMode);
    const rows: Prisma.InvoiceItemCreateManyInput[] = items.map((it, i) => ({
      tenantId,
      invoiceId,
      position: i,
      description: it.description,
      hsnSac: it.hsnSac ?? null,
      quantity: new Prisma.Decimal(String(it.quantity)),
      unitPrice: new Prisma.Decimal(String(it.unitPrice)),
      discountPercent: new Prisma.Decimal(String(it.discountPercent)),
      taxRate: new Prisma.Decimal(String(it.taxRate)),
      taxableAmount: calc.lines[i].taxableAmount,
      cgstAmount: calc.lines[i].cgstAmount,
      sgstAmount: calc.lines[i].sgstAmount,
      igstAmount: calc.lines[i].igstAmount,
      total: calc.lines[i].total,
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
      balanceDue: calc.total,
    };
    return { rows, totals };
  }

  create(input: CreateInvoiceInput): Promise<InvoiceDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await this.profile(tx, tenantId);
      const client = await this.loadClient(tx, tenantId, input.clientId);
      await this.checkProject(tx, tenantId, input.projectId, client.id);
      const issueDate = input.issueDate ?? todayIso(profile.timezone);
      const dueDate = input.dueDate ?? addDaysIso(issueDate, client.paymentTermsDays);
      if (dueDate < issueDate) throw badRequest('Due date cannot be before the issue date');
      const pos = input.placeOfSupplyStateCode ?? client.stateCode ?? null;
      const taxMode = input.taxMode ?? deriveTaxMode({ sellerStateCode: profile.stateCode, placeOfSupplyStateCode: pos, clientCountry: client.country });
      const id = randomUUID();
      const { rows, totals } = this.itemRows(tenantId, id, input.items, taxMode);
      const invoice = await tx.invoice.create({
        data: {
          id,
          tenantId,
          number: draftNumber(),
          clientId: client.id,
          projectId: input.projectId ?? null,
          status: 'DRAFT',
          issueDate: dbDate(issueDate),
          dueDate: dbDate(dueDate),
          currency: client.currency || profile.currency,
          taxMode,
          placeOfSupplyStateCode: pos,
          notes: input.notes ?? null,
          terms: input.terms ?? null,
          createdById: auth.membershipId,
          ...totals,
        },
      });
      if (rows.length) await tx.invoiceItem.createMany({ data: rows });
      await this.audit.record(tx, {
        action: 'invoice.created',
        entityType: 'invoice',
        entityId: invoice.id,
        summary: `Created draft invoice for ${client.name} (${money(totals.total)} ${invoice.currency})`,
      });
      await this.events.publish(tx, 'invoice.created', { invoiceId: invoice.id, clientId: client.id, total: money(totals.total)!, currency: invoice.currency });
      return this.detail(tx, invoice.id);
    });
  }

  update(id: string, input: UpdateInvoiceInput): Promise<InvoiceDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const existing = assertFound(await tx.invoice.findFirst({ where: { id, tenantId }, include: { items: { orderBy: { position: 'asc' } } } }), 'Invoice');
      if (existing.status !== 'DRAFT') throw conflict('Only draft invoices can be edited', 'INVOICE_NOT_DRAFT');
      const profile = await this.profile(tx, tenantId);
      const clientId = input.clientId ?? existing.clientId;
      const client = await this.loadClient(tx, tenantId, clientId);
      const projectId = input.projectId !== undefined ? input.projectId : existing.projectId;
      await this.checkProject(tx, tenantId, projectId, client.id);
      const issueDate = input.issueDate ?? dateOnly(existing.issueDate)!;
      const dueDate = input.dueDate ?? (input.clientId && input.clientId !== existing.clientId ? addDaysIso(issueDate, client.paymentTermsDays) : dateOnly(existing.dueDate)!);
      if (dueDate < issueDate) throw badRequest('Due date cannot be before the issue date');
      const clientChanged = clientId !== existing.clientId;
      const pos = input.placeOfSupplyStateCode !== undefined ? input.placeOfSupplyStateCode ?? client.stateCode ?? null : clientChanged ? client.stateCode ?? null : existing.placeOfSupplyStateCode;
      // undefined → keep current mode (re-derive if the client changed); null → re-derive; value → explicit override.
      const taxMode: TaxMode =
        input.taxMode ??
        (input.taxMode === undefined && !clientChanged && input.placeOfSupplyStateCode === undefined
          ? existing.taxMode
          : deriveTaxMode({ sellerStateCode: profile.stateCode, placeOfSupplyStateCode: pos, clientCountry: client.country }));
      const items: InvoiceItem[] =
        input.items ??
        existing.items.map((it) => ({
          description: it.description,
          hsnSac: it.hsnSac,
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          discountPercent: Number(it.discountPercent),
          taxRate: Number(it.taxRate),
        }));
      const { rows, totals } = this.itemRows(tenantId, id, items, taxMode);
      await tx.invoiceItem.deleteMany({ where: { invoiceId: id, tenantId } });
      if (rows.length) await tx.invoiceItem.createMany({ data: rows });
      const data = {
        clientId,
        projectId: projectId ?? null,
        issueDate: dbDate(issueDate),
        dueDate: dbDate(dueDate),
        taxMode,
        placeOfSupplyStateCode: pos,
        notes: input.notes !== undefined ? input.notes : existing.notes,
        terms: input.terms !== undefined ? input.terms : existing.terms,
        currency: clientChanged ? client.currency || profile.currency : existing.currency,
        ...totals,
      };
      await tx.invoice.update({ where: { id }, data });
      const { items: _items, ...before } = existing;
      await this.audit.record(tx, {
        action: 'invoice.updated',
        entityType: 'invoice',
        entityId: id,
        summary: `Updated draft invoice (${money(totals.total)} ${data.currency})`,
        changes: AuditService.diff(before as unknown as Record<string, unknown>, data) as Prisma.InputJsonValue,
      });
      return this.detail(tx, id);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const inv = assertFound(await tx.invoice.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Invoice');
      if (inv.status !== 'DRAFT') throw conflict('Issued invoices cannot be deleted — cancel them instead', 'INVOICE_NOT_DRAFT');
      await tx.invoice.delete({ where: { id } });
      await this.audit.record(tx, { action: 'invoice.deleted', entityType: 'invoice', entityId: id, summary: `Deleted draft invoice (${money(inv.total)} ${inv.currency})` });
    });
  }

  issue(id: string): Promise<InvoiceDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const inv = assertFound(await tx.invoice.findFirst({ where: { id, tenantId }, include: { client: true, _count: { select: { items: true } } } }), 'Invoice');
      if (inv.status !== 'DRAFT') throw conflict('Only draft invoices can be issued', 'INVOICE_NOT_DRAFT');
      if (inv._count.items === 0) throw badRequest('Add at least one line item before issuing', 'INVOICE_EMPTY');
      if (!inv.total.greaterThan(0)) throw badRequest('Invoice total must be greater than zero', 'INVOICE_ZERO_TOTAL');
      if (inv.client.deletedAt) throw badRequest('Client has been deleted', 'INVALID_CLIENT');
      // Atomic sequence: the row lock taken by this UPDATE serialises concurrent issues for the tenant.
      const profile = await tx.companyProfile.update({ where: { tenantId }, data: { invoiceNextNumber: { increment: 1 } } });
      const seq = profile.invoiceNextNumber - 1;
      const number = formatInvoiceNumber(profile.invoicePrefix, fiscalYearLabel(inv.issueDate, profile.fiscalYearStartMonth), seq);
      if (await tx.invoice.findFirst({ where: { tenantId, number }, select: { id: true } })) {
        throw conflict(`Invoice number ${number} already exists — adjust the next invoice number in company settings`, 'INVOICE_NUMBER_TAKEN');
      }
      const updated = await tx.invoice.updateMany({
        where: { id, tenantId, status: 'DRAFT' },
        data: {
          number,
          status: 'ISSUED',
          issuedAt: new Date(),
          sellerSnapshot: sellerParty(profile) as unknown as Prisma.InputJsonObject,
          buyerSnapshot: buyerParty(inv.client) as unknown as Prisma.InputJsonObject,
          amountPaid: 0,
          balanceDue: inv.total,
        },
      });
      if (updated.count !== 1) throw conflict('Invoice was modified concurrently, please retry', 'CONCURRENT_UPDATE');
      await this.audit.record(tx, { action: 'invoice.issued', entityType: 'invoice', entityId: id, summary: `Issued invoice ${number} to ${inv.client.name} (${money(inv.total)} ${inv.currency})` });
      await this.events.publish(tx, 'invoice.issued', {
        invoiceId: id,
        invoiceNumber: number,
        clientId: inv.clientId,
        total: money(inv.total)!,
        currency: inv.currency,
        dueDate: dateOnly(inv.dueDate)!,
      });
      return this.detail(tx, id);
    });
  }

  cancel(id: string): Promise<InvoiceDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await lockInvoice(tx, id);
      const inv = assertFound(await tx.invoice.findFirst({ where: { id, tenantId } }), 'Invoice');
      if (inv.status === 'CANCELLED') throw conflict('Invoice is already cancelled', 'INVOICE_CANCELLED');
      if (inv.status === 'DRAFT') throw conflict('Draft invoices can be deleted instead of cancelled', 'INVOICE_NOT_ISSUED');
      const paid = await tx.payment.count({ where: { tenantId, invoiceId: id, status: 'SUCCEEDED' } });
      if (paid > 0) throw conflict('Invoices with recorded payments cannot be cancelled — refund the payments first', 'INVOICE_HAS_PAYMENTS');
      await tx.invoice.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), balanceDue: 0 } });
      await this.audit.record(tx, {
        action: 'invoice.cancelled',
        entityType: 'invoice',
        entityId: id,
        summary: `Cancelled invoice ${inv.number}`,
        changes: { status: { from: inv.status, to: 'CANCELLED' } },
      });
      await this.events.publish(tx, 'invoice.cancelled', {
        invoiceId: id,
        invoiceNumber: inv.number,
        clientId: inv.clientId,
        total: money(inv.total)!,
        currency: inv.currency,
        previousStatus: inv.status,
        cancelledById: auth.membershipId,
        cancelledByName: auth.name,
      });
      return this.detail(tx, id);
    });
  }
}

export function draftNumber() {
  return `DRAFT-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
}

/** Row lock to serialise money movements on one invoice. */
export async function lockInvoice(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id}::uuid FOR UPDATE`;
}

/** Status after a change in amount paid. Past-due unpaid invoices stay/return to OVERDUE. */
export function statusAfterPayment(current: InvoiceStatus, total: Prisma.Decimal, paid: Prisma.Decimal, overdue: boolean): InvoiceStatus {
  if (paid.greaterThanOrEqualTo(total)) return 'PAID';
  if (overdue && current === 'OVERDUE') return 'OVERDUE';
  return paid.greaterThan(0) ? 'PARTIALLY_PAID' : 'ISSUED';
}
