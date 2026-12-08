import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type PaymentOrder } from '@prisma/client';
import {
  RAZORPAY_PROVIDER_KEY,
  RAZORPAY_WEBHOOK_EVENTS,
  razorpayModeFromKeyId,
  type Paginated,
  type PaymentDto,
  type PaymentOrderDto,
  type PaymentOrderListQuery,
  type PaymentOrderRefreshResultDto,
  type PaymentOrderStatus,
  type PublicPayInvoiceDto,
  type PublicPayOrderDto,
  type PublicPayVerifyResultDto,
  type RazorpayStatusDto,
  type RazorpayVerifyInput,
} from '@splec/shared';
import { pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import {
  OPEN_INVOICE_STATUSES,
  isInvoiceOverdue,
  paymentInclude,
  toPaymentDto,
  todayIso,
} from '../finance/finance.utils';
import { PaymentsService } from '../finance/payments.service';
import { PayLinksService, invalidPayLink } from './pay-links.service';
import {
  RazorpayApi,
  RazorpayApiError,
  type RazorpayOrderEntity,
  type RazorpayPaymentEntity,
} from './razorpay.api';
import { RazorpayConnections, type RazorpayConnection } from './razorpay-connections';
import {
  absoluteAppUrl,
  mapRazorpayMethod,
  maskKeyId,
  orderReceipt,
  razorpayWebhookUrl,
  supportsCentMinorUnit,
  toPaise,
  verifyCheckoutSignature,
} from './razorpay.utils';

/** A CREATED order for the same amount is reused for this long (avoids an order per click). */
const ORDER_REUSE_MS = 15 * 60_000;
/** Razorpay's minimum order amount (₹1.00). */
const MIN_ORDER_MINOR_UNITS = 100;

export type PaymentSource = 'checkout' | 'webhook' | 'reconciliation';

export type ApplyOutcome =
  | { kind: 'recorded'; payment: PaymentDto; overpaidBy: string | null }
  | { kind: 'already_recorded'; payment: PaymentDto }
  | { kind: 'pending'; status: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'mismatch'; reason: string };

interface OnlineBlocker {
  code: string;
  message: string;
  status: HttpStatus;
}

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

const isOpen = (status: string) => (OPEN_INVOICE_STATUSES as readonly string[]).includes(status);
const safeColor = (v: string | null | undefined) => (v && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : null);
const safeImageUrl = (v: string | null | undefined) =>
  v && /^(https:\/\/|\/(?!\/)|data:image\/)/i.test(v) ? v : null;

function paymentTime(p: RazorpayPaymentEntity): Date {
  const now = Date.now();
  const at = typeof p.created_at === 'number' && p.created_at > 0 ? p.created_at * 1000 : now;
  return new Date(Math.min(at, now));
}

type OrderRow = PaymentOrder & { invoice: { number: string; client: { name: string } | null } };
type PaymentRow = Prisma.PaymentGetPayload<object>;

function toOrderDto(o: OrderRow, p: PaymentRow | undefined): PaymentOrderDto {
  return {
    id: o.id,
    gateway: o.gateway,
    gatewayOrderId: o.gatewayOrderId,
    invoiceId: o.invoiceId,
    invoiceNumber: o.invoice.number,
    clientName: o.invoice.client?.name ?? null,
    amount: money(o.amount)!,
    currency: o.currency,
    status: o.status as PaymentOrderStatus,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    paidAt: o.paidAt?.toISOString() ?? null,
    payment: p
      ? {
          id: p.id,
          receiptNumber: p.receiptNumber,
          gatewayPaymentId: p.gatewayPaymentId,
          method: p.method,
          amount: money(p.amount)!,
          status: p.status,
        }
      : null,
  };
}

const orderInclude = { invoice: { select: { number: true, client: { select: { name: true } } } } } as const;

/**
 * Online invoice payments through the company's own Razorpay account: public checkout (order + verify),
 * idempotent recording shared by checkout, webhooks and reconciliation, and the admin status/order views.
 * A payment is only ever recorded after Elqyra has confirmed it server-side (signature + Razorpay API or a
 * signed webhook) — never on the browser's word.
 */
@Injectable()
export class RazorpayPaymentsService {
  private readonly logger = new Logger('Razorpay');

  constructor(
    private readonly db: Db,
    private readonly api: RazorpayApi,
    private readonly connections: RazorpayConnections,
    private readonly payLinks: PayLinksService,
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  // ───────────── Public pay page ─────────────

  async publicInvoice(token: string): Promise<PublicPayInvoiceDto> {
    const link = await this.payLinks.resolve(token);
    const { tenantId } = link;
    return this.db.tenant(
      async (tx) => {
        const inv = await tx.invoice.findFirst({
          where: { id: link.invoiceId, tenantId },
          include: {
            client: { select: { name: true } },
            items: {
              orderBy: { position: 'asc' },
              take: 20,
              select: { description: true, quantity: true, total: true },
            },
            _count: { select: { items: true } },
          },
        });
        if (!inv || inv.status === 'DRAFT') throw invalidPayLink();
        const profile = await tx.companyProfile.findUnique({ where: { tenantId } });
        await tx.shareLink.update({
          where: { id: link.linkId },
          data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
        });
        const conn = await this.connections.forTenant(tx, tenantId);
        const payable = isOpen(inv.status) && inv.balanceDue.greaterThan(0);
        const blocker = payable ? this.onlineBlocker(conn, inv.currency, inv.balanceDue) : null;
        const buyer = inv.buyerSnapshot as { name?: unknown } | null;
        return {
          company: {
            name: profile?.displayName ?? 'Company',
            logoUrl: safeImageUrl(profile?.logoUrl),
            brandColor: safeColor(profile?.brandColor),
            email: profile?.email ?? null,
            phone: profile?.phone ?? null,
          },
          invoice: {
            number: inv.number,
            issueDate: dateOnly(inv.issueDate)!,
            dueDate: dateOnly(inv.dueDate)!,
            status: inv.status,
            isOverdue: isInvoiceOverdue(inv, todayIso(profile?.timezone ?? 'Asia/Kolkata')),
            currency: inv.currency,
            subtotal: money(inv.subtotal)!,
            taxTotal: money(inv.taxTotal)!,
            total: money(inv.total)!,
            amountPaid: money(inv.amountPaid)!,
            balanceDue: money(inv.balanceDue)!,
            items: inv.items.map((it) => ({
              description: it.description,
              quantity: it.quantity.toString(),
              total: money(it.total)!,
            })),
            itemCount: inv._count.items,
          },
          client: { name: typeof buyer?.name === 'string' && buyer.name ? buyer.name : inv.client.name },
          payable,
          online:
            payable && !blocker && conn
              ? { provider: RAZORPAY_PROVIDER_KEY, keyId: conn.keyId, mode: conn.mode }
              : null,
          onlineUnavailableReason: blocker?.message ?? null,
          linkExpiresAt: link.expiresAt?.toISOString() ?? null,
        };
      },
      { tenantId },
    );
  }

  async createOrder(token: string): Promise<PublicPayOrderDto> {
    const link = await this.payLinks.resolve(token);
    const { tenantId } = link;
    const prep = await this.db.tenant(
      async (tx) => {
        const inv = await tx.invoice.findFirst({
          where: { id: link.invoiceId, tenantId },
          include: { client: { select: { name: true, email: true, phone: true } } },
        });
        if (!inv || inv.status === 'DRAFT') throw invalidPayLink();
        if (!isOpen(inv.status) || !inv.balanceDue.greaterThan(0)) {
          throw conflict('This invoice has no balance due.', 'INVOICE_NOT_PAYABLE');
        }
        const conn = await this.connections.forTenant(tx, tenantId);
        const blocker = this.onlineBlocker(conn, inv.currency, inv.balanceDue);
        if (blocker)
          throw new HttpException({ message: blocker.message, code: blocker.code }, blocker.status);
        if (!conn)
          throw conflict("Online payment isn't enabled for this company yet.", 'GATEWAY_NOT_CONNECTED');
        const profile = await tx.companyProfile.findUnique({ where: { tenantId } });
        const reusable = await tx.paymentOrder.findFirst({
          where: {
            tenantId,
            invoiceId: inv.id,
            gateway: 'RAZORPAY',
            status: 'CREATED',
            amount: inv.balanceDue,
            currency: inv.currency,
            createdAt: { gt: new Date(Math.max(Date.now() - ORDER_REUSE_MS, conn.updatedAt.getTime())) },
          },
          orderBy: { createdAt: 'desc' },
        });
        return { inv, conn, profile, reusable };
      },
      { tenantId },
    );
    const { inv, conn, profile, reusable } = prep;
    const amount = toPaise(inv.balanceDue);
    const companyName = profile?.displayName ?? 'Company';
    const options = {
      keyId: conn.keyId,
      amount,
      currency: inv.currency,
      companyName,
      description: `Invoice ${inv.number}`,
      image: absoluteAppUrl(safeImageUrl(profile?.logoUrl)),
      themeColor: safeColor(profile?.brandColor),
      prefill: { name: inv.client.name, email: inv.client.email ?? '', contact: inv.client.phone ?? '' },
    };
    if (reusable) return { orderId: reusable.gatewayOrderId, ...options };

    let order: RazorpayOrderEntity;
    try {
      order = await this.api.createOrder(conn, {
        amount,
        currency: inv.currency,
        receipt: orderReceipt(inv.number),
        notes: { tenantId, invoiceId: inv.id, invoiceNumber: inv.number.slice(0, 200) },
      });
    } catch (e) {
      throw await this.gatewayFailure(conn, e, 'start the payment');
    }
    if (
      typeof order.id !== 'string' ||
      !/^order_[A-Za-z0-9]+$/.test(order.id) ||
      order.amount !== amount ||
      order.currency !== inv.currency
    ) {
      this.logger.error(`Razorpay returned an unexpected order for invoice ${inv.id}`);
      throw new BadGatewayException({
        message: 'The payment gateway returned an unexpected response. Please try again.',
        code: 'GATEWAY_ERROR',
      });
    }
    const orderId = order.id;
    await this.db.tenant(
      (tx) =>
        tx.paymentOrder.create({
          data: {
            tenantId,
            invoiceId: inv.id,
            gateway: 'RAZORPAY',
            gatewayOrderId: orderId,
            amount: inv.balanceDue,
            currency: inv.currency,
            status: 'CREATED',
          },
        }),
      { tenantId },
    );
    return { orderId, ...options };
  }

  async verify(token: string, input: RazorpayVerifyInput): Promise<PublicPayVerifyResultDto> {
    const link = await this.payLinks.resolve(token);
    const { tenantId } = link;
    const { order, conn } = await this.db.tenant(
      async (tx) => {
        const order = await tx.paymentOrder.findFirst({
          where: {
            tenantId,
            invoiceId: link.invoiceId,
            gateway: 'RAZORPAY',
            gatewayOrderId: input.razorpay_order_id,
          },
        });
        if (!order) throw notFound('Payment order');
        return { order, conn: await this.connections.forTenant(tx, tenantId) };
      },
      { tenantId },
    );
    if (!conn) throw conflict("Online payment isn't enabled for this company.", 'GATEWAY_NOT_CONNECTED');
    if (
      !verifyCheckoutSignature(
        input.razorpay_order_id,
        input.razorpay_payment_id,
        input.razorpay_signature,
        conn.keySecret,
      )
    ) {
      this.logger.warn(`Rejected an invalid checkout signature for payment order ${order.id}`);
      throw new BadRequestException({
        message: 'Payment verification failed: the signature is invalid.',
        code: 'INVALID_SIGNATURE',
      });
    }
    const recorded = await this.findRecordedPayment(tenantId, input.razorpay_payment_id);
    if (recorded) return this.paidResult(recorded, input.razorpay_payment_id);

    let payment: RazorpayPaymentEntity;
    try {
      payment = await this.api.fetchPayment(conn, input.razorpay_payment_id);
    } catch (e) {
      const err = await this.gatewayFailure(conn, e, 'confirm the payment');
      throw new HttpException(
        {
          message:
            "We couldn't confirm this payment with Razorpay yet. If money was debited it will be recorded automatically — please don't pay again.",
          code: 'PAYMENT_UNCONFIRMED',
        },
        err.getStatus(),
      );
    }
    const outcome = await this.applyGatewayPayment(tenantId, order, payment, 'checkout');
    switch (outcome.kind) {
      case 'recorded':
      case 'already_recorded':
        return this.paidResult(outcome.payment, payment.id);
      case 'pending':
        return {
          status: 'pending',
          receiptNumber: null,
          amount: money(order.amount)!,
          currency: order.currency,
          gatewayPaymentId: payment.id,
          message:
            "Your bank has authorised the payment. It will show as paid once it's captured — please don't pay again.",
        };
      case 'failed':
        throw new BadRequestException({ message: outcome.reason, code: 'PAYMENT_FAILED' });
      case 'mismatch':
        this.logger.error(
          `Checkout payment ${payment.id} does not match payment order ${order.id}: ${outcome.reason}`,
        );
        throw new ConflictException({
          message:
            "This payment doesn't match the invoice order, so it wasn't recorded. Please contact the company.",
          code: 'PAYMENT_MISMATCH',
        });
    }
  }

  // ───────────── Idempotent recording (checkout, webhook, reconciliation) ─────────────

  /**
   * Records a Razorpay payment against the order's invoice exactly once. Safe to call concurrently and
   * repeatedly from any source: the invoice row lock + unique (tenant, gateway, gateway_payment_id) index
   * guarantee a single Payment, and a unique violation is treated as "already recorded".
   */
  async applyGatewayPayment(
    tenantId: string,
    order: PaymentOrder,
    p: RazorpayPaymentEntity,
    source: PaymentSource,
  ): Promise<ApplyOutcome> {
    if (!p || typeof p.id !== 'string' || !/^pay_[A-Za-z0-9]+$/.test(p.id))
      return { kind: 'mismatch', reason: 'Malformed payment entity' };
    if (p.order_id !== order.gatewayOrderId)
      return { kind: 'mismatch', reason: `Payment ${p.id} belongs to order ${String(p.order_id)}` };
    const expected = toPaise(order.amount);
    if (p.amount !== expected || p.currency !== order.currency) {
      return {
        kind: 'mismatch',
        reason: `Payment ${p.id} is ${String(p.amount)} ${String(p.currency)} but the order is ${expected} ${order.currency} (minor units)`,
      };
    }
    if (p.status !== 'captured') {
      const recorded = await this.findRecordedPayment(tenantId, p.id);
      if (recorded) return { kind: 'already_recorded', payment: recorded };
      if (p.status === 'authorized' || p.status === 'created') return { kind: 'pending', status: p.status };
      if (p.status === 'failed')
        return { kind: 'failed', reason: p.error_description || 'The payment failed. No money was taken.' };
      return {
        kind: 'failed',
        reason: `The payment is ${String(p.status)} in Razorpay and was not recorded.`,
      };
    }
    try {
      const res = await this.db.tenant(
        async (tx) => {
          const r = await this.payments.recordGatewayPayment({
            tenantId,
            invoiceId: order.invoiceId,
            gateway: 'RAZORPAY',
            gatewayPaymentId: p.id,
            amount: order.amount,
            currency: order.currency,
            method: mapRazorpayMethod(p.method),
            reference: p.id,
            notes: `Paid online via Razorpay${p.method ? ` (${p.method})` : ''} · order ${order.gatewayOrderId} · confirmed by ${source}`,
            receivedAt: paymentTime(p),
          });
          await tx.paymentOrder.updateMany({
            where: { id: order.id, tenantId, status: { not: 'PAID' } },
            data: { status: 'PAID', paymentId: r.payment.id, paidAt: new Date() },
          });
          return r;
        },
        { tenantId },
      );
      if (res.created)
        this.logger.log(`Recorded Razorpay payment ${p.id} (${source}) as ${res.payment.receiptNumber}`);
      return res.created
        ? { kind: 'recorded', payment: res.payment, overpaidBy: res.overpaidBy }
        : { kind: 'already_recorded', payment: res.payment };
    } catch (e) {
      if (isUniqueViolation(e)) {
        const recorded = await this.findRecordedPayment(tenantId, p.id);
        if (recorded) return { kind: 'already_recorded', payment: recorded };
      }
      throw e;
    }
  }

  /** A failed attempt (webhook `payment.failed`): the order becomes FAILED unless already paid; publishes `payment.failed`. */
  recordFailedAttempt(
    tenantId: string,
    order: PaymentOrder,
    p: RazorpayPaymentEntity,
  ): Promise<'failed' | 'ignored'> {
    return this.db.tenant(
      async (tx) => {
        const current = await tx.paymentOrder.findFirst({ where: { id: order.id, tenantId } });
        if (!current || current.status === 'PAID') return 'ignored';
        if (current.status !== 'FAILED')
          await tx.paymentOrder.update({ where: { id: current.id }, data: { status: 'FAILED' } });
        const inv = await tx.invoice.findFirst({
          where: { id: current.invoiceId, tenantId },
          select: { number: true, clientId: true },
        });
        await this.events.publish(
          tx,
          'payment.failed',
          {
            gateway: 'RAZORPAY',
            paymentOrderId: current.id,
            gatewayOrderId: current.gatewayOrderId,
            gatewayPaymentId: typeof p.id === 'string' ? p.id : null,
            invoiceId: current.invoiceId,
            invoiceNumber: inv?.number ?? null,
            clientId: inv?.clientId ?? null,
            amount: money(current.amount)!,
            currency: current.currency,
            method: typeof p.method === 'string' ? p.method : null,
            errorCode: typeof p.error_code === 'string' ? p.error_code : null,
            reason: typeof p.error_description === 'string' ? p.error_description.slice(0, 500) : null,
          },
          { tenantId },
        );
        return 'failed';
      },
      { tenantId },
    );
  }

  findOrderByGatewayId(tenantId: string, gatewayOrderId: string): Promise<PaymentOrder | null> {
    return this.db.tenant(
      (tx) => tx.paymentOrder.findFirst({ where: { tenantId, gateway: 'RAZORPAY', gatewayOrderId } }),
      { tenantId },
    );
  }

  /** Whether the invoice can be paid online right now (shown when staff create a pay link). */
  onlineForInvoice(
    tenantId: string,
    invoiceId: string,
  ): Promise<Pick<PublicPayInvoiceDto, 'online' | 'onlineUnavailableReason'>> {
    return this.db.tenant(
      async (tx) => {
        const inv = assertFound(
          await tx.invoice.findFirst({
            where: { id: invoiceId, tenantId },
            select: { currency: true, balanceDue: true },
          }),
          'Invoice',
        );
        const conn = await this.connections.forTenant(tx, tenantId);
        const blocker = this.onlineBlocker(conn, inv.currency, inv.balanceDue);
        return {
          online:
            !blocker && conn ? { provider: RAZORPAY_PROVIDER_KEY, mode: conn.mode, keyId: conn.keyId } : null,
          onlineUnavailableReason: blocker?.message ?? null,
        };
      },
      { tenantId },
    );
  }

  private async findRecordedPayment(tenantId: string, gatewayPaymentId: string): Promise<PaymentDto | null> {
    const row = await this.db.tenant(
      (tx) =>
        tx.payment.findFirst({
          where: { tenantId, gateway: 'RAZORPAY', gatewayPaymentId },
          include: paymentInclude,
        }),
      { tenantId },
    );
    return row ? toPaymentDto(row) : null;
  }

  private paidResult(payment: PaymentDto, gatewayPaymentId: string): PublicPayVerifyResultDto {
    return {
      status: 'paid',
      receiptNumber: payment.receiptNumber,
      amount: payment.amount,
      currency: payment.currency,
      gatewayPaymentId,
      message: payment.receiptNumber
        ? `Payment received — receipt ${payment.receiptNumber}.`
        : 'Payment received.',
    };
  }

  /** Why online payment can't be offered right now (null = it can). */
  private onlineBlocker(
    conn: RazorpayConnection | null,
    currency: string,
    balanceDue: Prisma.Decimal,
  ): OnlineBlocker | null {
    if (!conn)
      return {
        code: 'GATEWAY_NOT_CONNECTED',
        message: "Online payment isn't enabled for this company yet.",
        status: HttpStatus.CONFLICT,
      };
    if (conn.status !== 'CONNECTED') {
      return {
        code: 'GATEWAY_UNAVAILABLE',
        message: 'Online payment is temporarily unavailable.',
        status: HttpStatus.SERVICE_UNAVAILABLE,
      };
    }
    if (!supportsCentMinorUnit(currency)) {
      return {
        code: 'CURRENCY_NOT_SUPPORTED',
        message: `Online payment isn't available for ${currency} invoices.`,
        status: HttpStatus.CONFLICT,
      };
    }
    if (toPaise(balanceDue) < MIN_ORDER_MINOR_UNITS) {
      return {
        code: 'AMOUNT_TOO_SMALL',
        message: 'The balance due is below the minimum amount for online payment.',
        status: HttpStatus.BAD_REQUEST,
      };
    }
    return null;
  }

  /** Maps a Razorpay API failure to an HTTP error; flags the connection when Razorpay rejects the stored keys. */
  private async gatewayFailure(conn: RazorpayConnection, e: unknown, action: string): Promise<HttpException> {
    if (!(e instanceof RazorpayApiError)) {
      this.logger.error(
        `Unexpected error while trying to ${action}`,
        e instanceof Error ? e.stack : undefined,
      );
      return new BadGatewayException({
        message: `Couldn't ${action} with Razorpay. Please try again.`,
        code: 'GATEWAY_ERROR',
      });
    }
    if (e.kind === 'auth') {
      this.logger.warn(`Razorpay rejected the stored keys of connection ${conn.id} (HTTP ${e.httpStatus})`);
      await this.db.tenant((tx) => this.connections.markKeysRejected(tx, conn, `HTTP ${e.httpStatus}`), {
        tenantId: conn.tenantId,
      });
      return new ServiceUnavailableException({
        message: 'Online payment is temporarily unavailable. Please contact the company.',
        code: 'GATEWAY_UNAVAILABLE',
      });
    }
    if (e.kind === 'unavailable') {
      return new ServiceUnavailableException({
        message: "Couldn't reach Razorpay. Please try again in a moment.",
        code: 'GATEWAY_UNAVAILABLE',
      });
    }
    return new BadGatewayException({
      message: `Razorpay couldn't ${action}: ${e.message}`,
      code: 'GATEWAY_REJECTED',
    });
  }

  // ───────────── Admin: status, orders, reconciliation ─────────────

  status(): Promise<RazorpayStatusDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await tx.companyProfile.findUnique({ where: { tenantId }, select: { currency: true } });
      const currency = profile?.currency ?? 'INR';
      const row = await tx.integrationConnection.findFirst({
        where: { tenantId, provider: RAZORPAY_PROVIDER_KEY, status: { not: 'DISCONNECTED' } },
        orderBy: { createdAt: 'asc' },
      });
      const [orders, collected, webhooksReceived, webhooksRejected, lastWebhook, lastValid] =
        await Promise.all([
          tx.paymentOrder.groupBy({
            by: ['status'],
            where: { tenantId, gateway: 'RAZORPAY' },
            _count: { _all: true },
          }),
          tx.payment.aggregate({
            where: { tenantId, gateway: 'RAZORPAY', status: 'SUCCEEDED', currency },
            _count: { _all: true },
            _sum: { amount: true },
          }),
          tx.inboundWebhookEvent.count({
            where: { tenantId, provider: RAZORPAY_PROVIDER_KEY, signatureValid: true },
          }),
          tx.inboundWebhookEvent.count({
            where: { tenantId, provider: RAZORPAY_PROVIDER_KEY, signatureValid: false },
          }),
          tx.inboundWebhookEvent.findFirst({
            where: { tenantId, provider: RAZORPAY_PROVIDER_KEY },
            orderBy: { receivedAt: 'desc' },
          }),
          tx.inboundWebhookEvent.findFirst({
            where: { tenantId, provider: RAZORPAY_PROVIDER_KEY, signatureValid: true },
            orderBy: { receivedAt: 'desc' },
            select: { receivedAt: true },
          }),
        ]);
      const countOf = (s: string) => orders.find((g) => g.status === s)?._count._all ?? 0;
      const user = row?.connectedById
        ? await tx.user.findUnique({
            where: { id: row.connectedById },
            select: { email: true, firstName: true, lastName: true },
          })
        : null;
      const keyId = row ? this.connections.keyIdOf(row) : '';
      const mode = row ? razorpayModeFromKeyId(keyId) : null;
      return {
        connected: !!row && !!row.credentialsEnc,
        connection:
          row && mode
            ? {
                id: row.id,
                status: row.status,
                mode,
                keyIdMasked: maskKeyId(keyId),
                webhookUrl: razorpayWebhookUrl(row.id),
                connectedAt: row.createdAt.toISOString(),
                updatedAt: row.updatedAt.toISOString(),
                connectedBy: user
                  ? { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email }
                  : null,
                lastError: row.lastError,
              }
            : null,
        webhookEvents: [...RAZORPAY_WEBHOOK_EVENTS],
        lastWebhook: lastWebhook
          ? {
              receivedAt: lastWebhook.receivedAt.toISOString(),
              eventType: lastWebhook.eventType,
              status: lastWebhook.status,
              signatureValid: lastWebhook.signatureValid,
              error: lastWebhook.error,
            }
          : null,
        lastValidWebhookAt: lastValid?.receivedAt.toISOString() ?? null,
        currency,
        stats: {
          ordersAwaitingPayment: countOf('CREATED'),
          ordersPaid: countOf('PAID'),
          ordersFailed: countOf('FAILED'),
          paymentsRecorded: collected._count._all,
          amountCollected: money(collected._sum.amount ?? 0)!,
          webhooksReceived,
          webhooksRejected,
        },
      };
    });
  }

  listOrders(q: PaymentOrderListQuery): Promise<Paginated<PaymentOrderDto>> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const where: Prisma.PaymentOrderWhereInput = {
        tenantId,
        gateway: 'RAZORPAY',
        ...(q.status ? { status: q.status } : {}),
        ...(q.invoiceId ? { invoiceId: q.invoiceId } : {}),
      };
      const [rows, total] = await Promise.all([
        tx.paymentOrder.findMany({
          where,
          include: orderInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...pageArgs(q),
        }),
        tx.paymentOrder.count({ where }),
      ]);
      const payments = await this.paymentsById(
        tx,
        tenantId,
        rows.map((r) => r.paymentId),
      );
      return paginated(
        rows.map((r) => toOrderDto(r, r.paymentId ? payments.get(r.paymentId) : undefined)),
        total,
        q,
      );
    });
  }

  /** Reconciliation: pulls the order's payments from Razorpay and records any captured payment that was missed. */
  async refreshOrder(id: string): Promise<PaymentOrderRefreshResultDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const { order, conn } = await this.db.tenant(async (tx) => {
      const order = assertFound(
        await tx.paymentOrder.findFirst({ where: { id, tenantId, gateway: 'RAZORPAY' } }),
        'Payment order',
      );
      return { order, conn: await this.connections.forTenant(tx, tenantId) };
    });
    if (!conn) throw conflict('Connect Razorpay to reconcile payment orders.', 'GATEWAY_NOT_CONNECTED');
    let items: RazorpayPaymentEntity[];
    try {
      items = (await this.api.fetchOrderPayments(conn, order.gatewayOrderId)).items ?? [];
    } catch (e) {
      throw await this.gatewayFailure(conn, e, 'load the payments for this order');
    }
    const counts = { recorded: 0, alreadyRecorded: 0, pending: 0, failed: 0, mismatched: 0 };
    for (const p of items) {
      const outcome = await this.applyGatewayPayment(tenantId, order, p, 'reconciliation');
      if (outcome.kind === 'recorded') counts.recorded++;
      else if (outcome.kind === 'already_recorded') counts.alreadyRecorded++;
      else if (outcome.kind === 'pending') counts.pending++;
      else if (outcome.kind === 'failed') counts.failed++;
      else {
        counts.mismatched++;
        this.logger.warn(
          `Skipped Razorpay payment during reconciliation of order ${order.id}: ${outcome.reason}`,
        );
      }
    }
    const parts = [
      counts.recorded && `${counts.recorded} payment${counts.recorded === 1 ? '' : 's'} recorded`,
      counts.alreadyRecorded && `${counts.alreadyRecorded} already recorded`,
      counts.pending && `${counts.pending} awaiting capture`,
      counts.failed && `${counts.failed} failed`,
      counts.mismatched && `${counts.mismatched} didn't match the order and were skipped`,
    ].filter(Boolean);
    const message =
      items.length === 0 ? 'No payments have been made for this order yet.' : `${parts.join(', ')}.`;
    const dto = await this.db.tenant(async (tx) => {
      if (counts.recorded + counts.alreadyRecorded + counts.pending === 0 && counts.failed > 0) {
        await tx.paymentOrder.updateMany({
          where: { id: order.id, tenantId, status: 'CREATED' },
          data: { status: 'FAILED' },
        });
      }
      await this.audit.record(tx, {
        action: 'payment_order.reconciled',
        entityType: 'payment_order',
        entityId: order.id,
        summary: `Reconciled Razorpay order ${order.gatewayOrderId} — ${message}`,
        changes: counts,
      });
      const row = assertFound(
        await tx.paymentOrder.findFirst({ where: { id: order.id, tenantId }, include: orderInclude }),
        'Payment order',
      );
      const payments = await this.paymentsById(tx, tenantId, [row.paymentId]);
      return toOrderDto(row, row.paymentId ? payments.get(row.paymentId) : undefined);
    });
    return {
      order: dto,
      recorded: counts.recorded,
      alreadyRecorded: counts.alreadyRecorded,
      pending: counts.pending,
      failed: counts.failed,
      message,
    };
  }

  private async paymentsById(tx: Tx, tenantId: string, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = unique.length ? await tx.payment.findMany({ where: { tenantId, id: { in: unique } } }) : [];
    return new Map(rows.map((p) => [p.id, p]));
  }
}
