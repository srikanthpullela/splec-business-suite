import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Paginated, PaymentDto, PaymentListQuery, RecordPaymentInput, RefundInput } from '@splec/shared';
import { pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { OPEN_INVOICE_STATUSES, isInvoiceOverdue, paymentInclude, toPaymentDto, todayIso, zonedStartOfDay } from './finance.utils';
import { lockInvoice, statusAfterPayment } from './invoices.service';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  list(q: PaymentListQuery): Promise<Paginated<PaymentDto>> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await tx.companyProfile.findUnique({ where: { tenantId } });
      const tz = profile?.timezone ?? 'Asia/Kolkata';
      const and: Prisma.PaymentWhereInput[] = [{ tenantId }];
      if (q.invoiceId) and.push({ invoiceId: q.invoiceId });
      if (q.clientId) and.push({ clientId: q.clientId });
      if (q.method) and.push({ method: q.method });
      if (q.from) and.push({ receivedAt: { gte: zonedStartOfDay(q.from, tz) } });
      if (q.to) and.push({ receivedAt: { lt: new Date(zonedStartOfDay(q.to, tz).getTime() + 86_400_000) } });
      if (q.q) {
        and.push({
          OR: [
            { receiptNumber: { contains: q.q, mode: 'insensitive' } },
            { reference: { contains: q.q, mode: 'insensitive' } },
            { invoice: { number: { contains: q.q, mode: 'insensitive' } } },
            { client: { name: { contains: q.q, mode: 'insensitive' } } },
          ],
        });
      }
      const where = { AND: and };
      const [rows, total] = await Promise.all([
        tx.payment.findMany({ where, include: paymentInclude, orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }], ...pageArgs(q) }),
        tx.payment.count({ where }),
      ]);
      return paginated(rows.map(toPaymentDto), total, q);
    });
  }

  record(input: RecordPaymentInput): Promise<PaymentDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const exists = await tx.invoice.findFirst({ where: { id: input.invoiceId, tenantId }, select: { id: true } });
      if (!exists) throw new BadRequestException({ message: 'Invoice not found', code: 'INVALID_INVOICE' });
      await lockInvoice(tx, input.invoiceId);
      const inv = assertFound(await tx.invoice.findFirst({ where: { id: input.invoiceId, tenantId } }), 'Invoice');
      if (!(OPEN_INVOICE_STATUSES as readonly string[]).includes(inv.status)) {
        throw conflict(`Payments can only be recorded against issued, unpaid invoices (invoice is ${inv.status.toLowerCase().replace('_', ' ')})`, 'INVOICE_NOT_PAYABLE');
      }
      const amount = new Prisma.Decimal(String(input.amount));
      if (amount.lessThanOrEqualTo(0)) throw new BadRequestException({ message: 'Amount must be greater than 0', code: 'VALIDATION_ERROR' });
      if (amount.greaterThan(inv.balanceDue)) {
        throw new BadRequestException({ message: `Amount exceeds the balance due (${money(inv.balanceDue)} ${inv.currency})`, code: 'OVERPAYMENT' });
      }
      const profile = await tx.companyProfile.findUnique({ where: { tenantId } });
      const tz = profile?.timezone ?? 'Asia/Kolkata';
      const receiptNumber = await nextReceiptNumber(tx, tenantId);
      const receivedAt = !input.receivedAt
        ? new Date()
        : input.receivedAt.length === 10
          ? new Date(zonedStartOfDay(input.receivedAt, tz).getTime() + 12 * 3_600_000) // date-only → local noon
          : new Date(input.receivedAt);
      const payment = await tx.payment.create({
        data: {
          tenantId,
          invoiceId: inv.id,
          clientId: inv.clientId,
          amount,
          currency: inv.currency,
          method: input.method,
          status: 'SUCCEEDED',
          gateway: 'MANUAL',
          reference: input.reference ?? null,
          notes: input.notes ?? null,
          receiptNumber,
          receivedAt,
          recordedById: auth.membershipId,
        },
        include: paymentInclude,
      });
      const amountPaid = inv.amountPaid.add(amount);
      const balanceDue = inv.total.sub(amountPaid);
      const status = statusAfterPayment(inv.status, inv.total, amountPaid, isInvoiceOverdue(inv, todayIso(tz)));
      await tx.invoice.update({ where: { id: inv.id }, data: { amountPaid, balanceDue, status } });
      await this.audit.record(tx, {
        action: 'payment.recorded',
        entityType: 'payment',
        entityId: payment.id,
        summary: `Recorded ${money(amount)} ${inv.currency} (${input.method}) against ${inv.number} — receipt ${receiptNumber}`,
        changes: { invoiceStatus: { from: inv.status, to: status }, balanceDue: { from: money(inv.balanceDue), to: money(balanceDue) } },
      });
      await this.events.publish(tx, 'payment.received', {
        paymentId: payment.id,
        invoiceId: inv.id,
        invoiceNumber: inv.number,
        amount: money(amount)!,
        currency: inv.currency,
        clientId: inv.clientId,
      });
      return toPaymentDto(payment);
    });
  }

  refund(id: string, input: RefundInput): Promise<PaymentDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const existing = assertFound(await tx.payment.findFirst({ where: { id, tenantId } }), 'Payment');
      if (existing.invoiceId) await lockInvoice(tx, existing.invoiceId);
      const payment = assertFound(await tx.payment.findFirst({ where: { id, tenantId } }), 'Payment');
      if (payment.status !== 'SUCCEEDED') throw conflict('Only successful payments can be refunded', 'PAYMENT_NOT_REFUNDABLE');
      const note = `Refunded ${dateOnly(new Date())}${input.reason ? `: ${input.reason}` : ''}`;
      const updated = await tx.payment.update({
        where: { id },
        data: { status: 'REFUNDED', notes: payment.notes ? `${payment.notes}\n${note}` : note },
        include: paymentInclude,
      });
      let invoiceChange: Record<string, unknown> = {};
      let invoiceNumber: string | null = null;
      if (payment.invoiceId) {
        const inv = assertFound(await tx.invoice.findFirst({ where: { id: payment.invoiceId, tenantId } }), 'Invoice');
        const profile = await tx.companyProfile.findUnique({ where: { tenantId } });
        const amountPaid = Prisma.Decimal.max(inv.amountPaid.sub(payment.amount), 0);
        const balanceDue = inv.total.sub(amountPaid);
        const status = inv.status === 'CANCELLED' ? 'CANCELLED' : statusAfterPayment(inv.status, inv.total, amountPaid, isInvoiceOverdue({ status: 'ISSUED', dueDate: inv.dueDate }, todayIso(profile?.timezone)));
        await tx.invoice.update({ where: { id: inv.id }, data: { amountPaid, balanceDue, status } });
        invoiceNumber = inv.number;
        invoiceChange = { invoiceStatus: { from: inv.status, to: status }, balanceDue: { from: money(inv.balanceDue), to: money(balanceDue) } };
      }
      await this.audit.record(tx, {
        action: 'payment.refunded',
        entityType: 'payment',
        entityId: id,
        summary: `Recorded refund of ${money(payment.amount)} ${payment.currency} (receipt ${payment.receiptNumber ?? '—'})${input.reason ? ` — ${input.reason}` : ''}`,
        changes: invoiceChange as Prisma.InputJsonObject,
      });
      await this.events.publish(tx, 'payment.refunded', {
        paymentId: id,
        receiptNumber: payment.receiptNumber,
        invoiceId: payment.invoiceId,
        invoiceNumber,
        clientId: payment.clientId,
        amount: money(payment.amount)!,
        currency: payment.currency,
        reason: input.reason ?? null,
        refundedById: auth.membershipId,
        refundedByName: auth.name,
      });
      return toPaymentDto(updated);
    });
  }
}

/** Per-tenant receipt sequence (RCPT-00001). Serialised with a transaction-scoped advisory lock. */
async function nextReceiptNumber(tx: Tx, tenantId: string): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`receipt:${tenantId}`}))`;
  const count = await tx.payment.count({ where: { tenantId, receiptNumber: { not: null } } });
  return `RCPT-${String(count + 1).padStart(5, '0')}`;
}
