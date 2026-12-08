import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { RAZORPAY_PROVIDER_KEY, RAZORPAY_WEBHOOK_EVENTS } from '@splec/shared';
import type { IncomingHttpHeaders } from 'node:http';
import { randomUUID } from 'node:crypto';
import { CryptoService } from '../../core/crypto/crypto.service';
import { Db } from '../../core/db/db.service';
import { FixedWindowLimiter } from './fixed-window-limiter';
import type { RazorpayPaymentEntity } from './razorpay.api';
import { RazorpayConnections } from './razorpay-connections';
import { RazorpayPaymentsService, isUniqueViolation } from './razorpay-payments.service';
import { verifyWebhookSignature } from './razorpay.utils';

type WebhookStatus = 'PROCESSED' | 'IGNORED' | 'FAILED';

export interface RazorpayWebhookAck {
  received: true;
  duplicate?: true;
  status?: WebhookStatus;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A delivery stuck in RECEIVED this long (crash mid-processing) may be taken over by a retry. */
const STALE_CLAIM_MS = 5 * 60_000;

const unknownEndpoint = () =>
  new NotFoundException({ message: 'Webhook endpoint not found', code: 'NOT_FOUND' });
const tooManyRejected = () =>
  new HttpException(
    { message: 'Too many invalid webhook requests', code: 'RATE_LIMITED' },
    HttpStatus.TOO_MANY_REQUESTS,
  );

function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const v = headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function parseJson(body: Buffer): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(body.toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `payload.payment.entity` of a Razorpay event, when it has the fields Elqyra relies on. */
function paymentEntityOf(event: Record<string, unknown>): RazorpayPaymentEntity | null {
  const entity = (event.payload as { payment?: { entity?: unknown } } | undefined)?.payment?.entity as
    Record<string, unknown> | undefined;
  if (!entity || typeof entity !== 'object') return null;
  if (
    typeof entity.id !== 'string' ||
    typeof entity.amount !== 'number' ||
    typeof entity.currency !== 'string' ||
    typeof entity.status !== 'string'
  )
    return null;
  return {
    ...(entity as unknown as RazorpayPaymentEntity),
    order_id: typeof entity.order_id === 'string' ? entity.order_id : null,
  };
}

/**
 * Receives Razorpay webhooks at `/webhooks/razorpay/:connectionId`. The tenant comes from the connection —
 * never from the payload — and nothing is trusted before `X-Razorpay-Signature` (HMAC-SHA256 of the raw
 * body with the company's webhook secret) verifies. Deliveries are logged in `inbound_webhook_events`
 * and deduplicated by Razorpay's event id, so retries and duplicates are no-ops.
 */
@Injectable()
export class RazorpayWebhooksService {
  private readonly logger = new Logger('RazorpayWebhooks');
  /** Invalid-signature / unknown-endpoint requests per source IP per minute (valid deliveries are never limited). */
  private readonly rejects = new FixedWindowLimiter(30, 60_000);

  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly connections: RazorpayConnections,
    private readonly payments: RazorpayPaymentsService,
  ) {}

  async receive(
    connectionId: string,
    headers: IncomingHttpHeaders,
    rawBody: Buffer | undefined,
    ip: string | undefined,
  ): Promise<RazorpayWebhookAck> {
    const source = ip || 'unknown';
    if (!UUID.test(connectionId)) throw this.reject(source, unknownEndpoint());
    const row = await this.db.system('razorpay webhook: resolve connection', (tx) =>
      tx.integrationConnection.findFirst({ where: { id: connectionId, provider: RAZORPAY_PROVIDER_KEY } }),
    );
    const conn = row ? this.connections.decode(row) : null;
    if (!conn) throw this.reject(source, unknownEndpoint());
    const { tenantId } = conn;

    const body = rawBody ?? Buffer.alloc(0);
    const signature = header(headers, 'x-razorpay-signature');
    const event = parseJson(body);
    const eventType = typeof event?.event === 'string' ? event.event.slice(0, 100) : null;

    if (!verifyWebhookSignature(body, signature, conn.webhookSecret)) {
      if (!this.rejects.hit(source)) throw tooManyRejected();
      await this.db.tenant(
        (tx) =>
          tx.inboundWebhookEvent.create({
            data: {
              tenantId,
              provider: RAZORPAY_PROVIDER_KEY,
              // Unique id so a forged delivery can never pre-empt (deduplicate) a genuine event id.
              eventId: `invalid:${randomUUID()}`,
              eventType,
              signatureValid: false,
              // The body is not trusted, so only metadata is kept.
              payload: {
                claimedEventId: header(headers, 'x-razorpay-event-id')?.slice(0, 200) ?? null,
                event: eventType,
                bytes: body.length,
                signaturePresent: !!signature,
              },
              status: 'FAILED',
              error: signature
                ? 'Signature mismatch — make sure the webhook secret in Elqyra matches the one in Razorpay'
                : 'Missing X-Razorpay-Signature header',
              processedAt: new Date(),
            },
          }),
        { tenantId },
      );
      this.logger.warn(`Rejected a Razorpay webhook with an invalid signature (connection ${conn.id})`);
      throw new BadRequestException({ message: 'Invalid webhook signature', code: 'INVALID_SIGNATURE' });
    }

    if (!event) {
      await this.db.tenant(
        (tx) =>
          tx.inboundWebhookEvent.create({
            data: {
              tenantId,
              provider: RAZORPAY_PROVIDER_KEY,
              eventId: `malformed:${randomUUID()}`,
              eventType: null,
              signatureValid: true,
              payload: { bytes: body.length },
              status: 'FAILED',
              error: 'Body is not a JSON object',
              processedAt: new Date(),
            },
          }),
        { tenantId },
      );
      throw new BadRequestException({
        message: 'Webhook body must be a JSON object',
        code: 'VALIDATION_ERROR',
      });
    }

    const eventId = (
      header(headers, 'x-razorpay-event-id') ||
      (typeof event.id === 'string' ? event.id : '') ||
      `sha256:${this.crypto.sha256(body.toString('utf8'))}`
    ).slice(0, 200);
    const claimed = await this.claim(tenantId, eventId, eventType, event);
    if (!claimed) return { received: true, duplicate: true };

    try {
      const result = await this.process(tenantId, eventType, event);
      await this.finish(tenantId, claimed, result.status, result.error);
      return { received: true, status: result.status };
    } catch (e) {
      this.logger.error(
        `Processing Razorpay webhook ${eventId} failed`,
        e instanceof Error ? e.stack : undefined,
      );
      await this.finish(
        tenantId,
        claimed,
        'FAILED',
        `Processing error (${e instanceof Error ? e.name : 'unknown'}) — Razorpay will retry`,
      ).catch(() => undefined);
      throw e;
    }
  }

  /** Counts an unauthenticated rejection; sheds the request with 429 when a source keeps failing. */
  private reject(source: string, error: HttpException): HttpException {
    return this.rejects.hit(source) ? error : tooManyRejected();
  }

  /**
   * Inserts the event (unique per tenant + provider + event id). Returns its id when this delivery should
   * process it, or null for a duplicate. Failed or abandoned deliveries are taken over by Razorpay's retry.
   */
  private async claim(
    tenantId: string,
    eventId: string,
    eventType: string | null,
    event: Record<string, unknown>,
  ): Promise<string | null> {
    const payload = event as Prisma.InputJsonObject;
    try {
      const created = await this.db.tenant(
        (tx) =>
          tx.inboundWebhookEvent.create({
            data: {
              tenantId,
              provider: RAZORPAY_PROVIDER_KEY,
              eventId,
              eventType,
              signatureValid: true,
              payload,
              status: 'RECEIVED',
            },
            select: { id: true },
          }),
        { tenantId },
      );
      return created.id;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
    const existing = await this.db.tenant(
      (tx) =>
        tx.inboundWebhookEvent.findFirst({
          where: { tenantId, provider: RAZORPAY_PROVIDER_KEY, eventId },
          select: { id: true, status: true, receivedAt: true },
        }),
      { tenantId },
    );
    if (!existing) return null;
    const abandoned =
      existing.status === 'RECEIVED' && existing.receivedAt.getTime() < Date.now() - STALE_CLAIM_MS;
    if (existing.status !== 'FAILED' && !abandoned) return null;
    const taken = await this.db.tenant(
      (tx) =>
        tx.inboundWebhookEvent.updateMany({
          where: { id: existing.id, status: existing.status },
          data: { status: 'RECEIVED', error: null, processedAt: null, payload },
        }),
      { tenantId },
    );
    return taken.count === 1 ? existing.id : null;
  }

  private async process(
    tenantId: string,
    eventType: string | null,
    event: Record<string, unknown>,
  ): Promise<{ status: WebhookStatus; error: string | null }> {
    if (!eventType || !(RAZORPAY_WEBHOOK_EVENTS as readonly string[]).includes(eventType)) {
      return { status: 'IGNORED', error: `Event ${eventType ?? '(none)'} is not used by Elqyra` };
    }
    const payment = paymentEntityOf(event);
    if (!payment) return { status: 'FAILED', error: 'The event has no usable payment entity' };
    if (!payment.order_id) return { status: 'IGNORED', error: 'The payment is not linked to an order' };
    const order = await this.payments.findOrderByGatewayId(tenantId, payment.order_id);
    if (!order) return { status: 'IGNORED', error: `No Elqyra payment order matches ${payment.order_id}` };

    if (eventType === 'payment.failed') {
      const r = await this.payments.recordFailedAttempt(tenantId, order, payment);
      return r === 'failed'
        ? { status: 'PROCESSED', error: null }
        : { status: 'IGNORED', error: 'The order is already paid' };
    }
    const outcome = await this.payments.applyGatewayPayment(tenantId, order, payment, 'webhook');
    switch (outcome.kind) {
      case 'recorded':
      case 'already_recorded':
        return { status: 'PROCESSED', error: null };
      case 'pending':
        return { status: 'IGNORED', error: `The payment is ${outcome.status}, not captured yet` };
      case 'failed':
        return { status: 'IGNORED', error: outcome.reason };
      case 'mismatch':
        this.logger.error(`Razorpay webhook payment does not match order ${order.id}: ${outcome.reason}`);
        return { status: 'FAILED', error: outcome.reason };
    }
  }

  private finish(tenantId: string, id: string, status: WebhookStatus, error: string | null) {
    return this.db.tenant(
      (tx) =>
        tx.inboundWebhookEvent.update({
          where: { id },
          data: { status, error: error ? error.slice(0, 500) : null, processedAt: new Date() },
        }),
      { tenantId },
    );
  }
}
