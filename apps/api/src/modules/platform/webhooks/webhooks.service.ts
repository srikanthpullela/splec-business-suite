import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Prisma, WebhookDelivery, WebhookEndpoint } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  WEBHOOK_ALL_EVENTS,
  WEBHOOK_PING_EVENT,
  WEBHOOK_SECRET_PREFIX,
  type CreateWebhookData,
  type DomainEventEnvelope,
  type Paginated,
  type UpdateWebhookData,
  type WebhookDeliveryDto,
  type WebhookDeliveryQuery,
  type WebhookEndpointDto,
  type WebhookEndpointWithSecretDto,
  type WebhookTestResultDto,
} from '@splec/shared';
import { paginated, pageArgs } from '../../../common/pagination';
import { AuditService } from '../../../core/audit/audit.service';
import { requireAuth } from '../../../core/auth/auth.decorators';
import { loadEnv } from '../../../core/config/env';
import { CryptoService } from '../../../core/crypto/crypto.service';
import { Db, type Tx } from '../../../core/db/db.service';
import { assertFound } from '../../../core/errors/app-errors';
import { EventBus } from '../../../core/events/event-bus';
import { assertSafeWebhookUrl } from './webhook-url';
import { WebhookSender, type WebhookPayload } from './webhook-sender.service';

type EndpointWithLast = WebhookEndpoint & { deliveries?: WebhookDelivery[] };

export function toEndpointDto(e: EndpointWithLast): WebhookEndpointDto {
  const last = e.deliveries?.[0];
  return {
    id: e.id,
    url: e.url,
    description: e.description,
    events: e.events,
    isActive: e.isActive,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
    lastDelivery: last ? { status: last.status, responseCode: last.responseCode, at: last.updatedAt.toISOString() } : null,
  };
}

export function toDeliveryDto(d: WebhookDelivery): WebhookDeliveryDto {
  return {
    id: d.id,
    endpointId: d.endpointId,
    eventId: d.eventId,
    eventType: d.eventType,
    status: d.status,
    attempts: d.attempts,
    responseCode: d.responseCode,
    durationMs: d.durationMs,
    error: d.error,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

const lastDeliveryInclude = { deliveries: { orderBy: { updatedAt: 'desc' as const }, take: 1 } };

/** Outgoing webhooks: endpoint management + signed, retried, logged delivery of domain events. */
@Injectable()
export class WebhooksService implements OnModuleInit {
  private readonly logger = new Logger('Webhooks');

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly bus: EventBus,
    private readonly sender: WebhookSender,
  ) {}

  onModuleInit() {
    this.bus.subscribe('*', 'webhooks', (event) => this.deliverEvent(event));
  }

  private get production() {
    return loadEnv().NODE_ENV === 'production';
  }

  private newSecret() {
    return `${WEBHOOK_SECRET_PREFIX}${this.crypto.randomToken(32)}`;
  }

  private async findOwn(tx: Tx, id: string) {
    const auth = requireAuth();
    return assertFound(await tx.webhookEndpoint.findFirst({ where: { id, tenantId: auth.tenantId! }, include: lastDeliveryInclude }), 'Webhook endpoint');
  }

  list(): Promise<WebhookEndpointDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.webhookEndpoint.findMany({ where: { tenantId: auth.tenantId! }, include: lastDeliveryInclude, orderBy: { createdAt: 'desc' } });
      return rows.map(toEndpointDto);
    });
  }

  async create(input: CreateWebhookData): Promise<WebhookEndpointWithSecretDto> {
    const auth = requireAuth();
    await assertSafeWebhookUrl(input.url, { production: this.production });
    const secret = this.newSecret();
    return this.db.tenant(async (tx) => {
      const endpoint = await tx.webhookEndpoint.create({
        data: {
          tenantId: auth.tenantId!,
          url: input.url,
          description: input.description,
          events: input.events,
          secretEnc: this.crypto.encrypt(secret),
          createdById: auth.userId,
        },
      });
      await this.audit.record(tx, {
        action: 'webhook.created',
        entityType: 'webhook_endpoint',
        entityId: endpoint.id,
        summary: `Added webhook endpoint ${endpoint.url}`,
        changes: { events: endpoint.events },
      });
      return { ...toEndpointDto(endpoint), secret };
    });
  }

  async update(id: string, input: UpdateWebhookData): Promise<WebhookEndpointDto> {
    if (input.url) await assertSafeWebhookUrl(input.url, { production: this.production });
    return this.db.tenant(async (tx) => {
      const before = await this.findOwn(tx, id);
      const data = {
        ...(input.url !== undefined && { url: input.url }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.events !== undefined && { events: input.events }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
      };
      const updated = await tx.webhookEndpoint.update({ where: { id: before.id }, data, include: lastDeliveryInclude });
      await this.audit.record(tx, {
        action: 'webhook.updated',
        entityType: 'webhook_endpoint',
        entityId: id,
        summary: `Updated webhook endpoint ${updated.url}`,
        changes: AuditService.diff(before as unknown as Record<string, unknown>, data) as Prisma.InputJsonObject,
      });
      return toEndpointDto(updated);
    });
  }

  remove(id: string): Promise<void> {
    return this.db.tenant(async (tx) => {
      const endpoint = await this.findOwn(tx, id);
      await tx.webhookEndpoint.delete({ where: { id: endpoint.id } });
      await this.audit.record(tx, { action: 'webhook.deleted', entityType: 'webhook_endpoint', entityId: id, summary: `Deleted webhook endpoint ${endpoint.url}` });
    });
  }

  rotateSecret(id: string): Promise<WebhookEndpointWithSecretDto> {
    const secret = this.newSecret();
    return this.db.tenant(async (tx) => {
      const endpoint = await this.findOwn(tx, id);
      const updated = await tx.webhookEndpoint.update({ where: { id: endpoint.id }, data: { secretEnc: this.crypto.encrypt(secret) }, include: lastDeliveryInclude });
      await this.audit.record(tx, { action: 'webhook.secret_rotated', entityType: 'webhook_endpoint', entityId: id, summary: `Rotated signing secret for ${endpoint.url}` });
      return { ...toEndpointDto(updated), secret };
    });
  }

  async deliveries(id: string, q: WebhookDeliveryQuery): Promise<Paginated<WebhookDeliveryDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.findOwn(tx, id);
      const where = { endpointId: id, tenantId: auth.tenantId! };
      const [items, total] = await Promise.all([
        tx.webhookDelivery.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
        tx.webhookDelivery.count({ where }),
      ]);
      return paginated(items.map(toDeliveryDto), total, q);
    });
  }

  /** Sends a synthetic `webhook.ping` right away (not via the outbox) and logs it as a delivery. */
  async test(id: string): Promise<WebhookTestResultDto> {
    const auth = requireAuth();
    const endpoint = await this.db.tenant((tx) => this.findOwn(tx, id));
    const eventId = randomUUID();
    const payload: WebhookPayload = {
      id: eventId,
      type: WEBHOOK_PING_EVENT,
      tenantId: auth.tenantId!,
      occurredAt: new Date().toISOString(),
      data: { message: 'This is a test delivery from Splec Business Suite.', endpointId: endpoint.id },
    };
    const result = await this.sender.send(endpoint.url, this.crypto.decrypt(endpoint.secretEnc), payload);
    await this.db.tenant((tx) =>
      tx.webhookDelivery.create({
        data: {
          tenantId: auth.tenantId!,
          endpointId: endpoint.id,
          eventId,
          eventType: WEBHOOK_PING_EVENT,
          status: result.ok ? 'SUCCEEDED' : 'FAILED',
          attempts: 1,
          responseCode: result.responseCode,
          durationMs: result.durationMs,
          error: result.error,
        },
      }),
    );
    return { status: result.ok ? 'SUCCEEDED' : 'FAILED', responseCode: result.responseCode, durationMs: result.durationMs, error: result.error };
  }

  /**
   * Outbox subscriber. Idempotent per (endpoint, event): deliveries that already succeeded
   * are skipped. Throws when any delivery failed so the outbox retries with backoff.
   */
  async deliverEvent(event: DomainEventEnvelope): Promise<void> {
    const tenantId = event.tenantId;
    const targets = await this.db.tenant(
      async (tx) => {
        const endpoints = await tx.webhookEndpoint.findMany({
          where: { tenantId, isActive: true, OR: [{ events: { has: event.type } }, { events: { has: WEBHOOK_ALL_EVENTS } }] },
        });
        const out: { endpoint: WebhookEndpoint; delivery: WebhookDelivery }[] = [];
        for (const endpoint of endpoints) {
          const delivery = await tx.webhookDelivery.upsert({
            where: { endpointId_eventId: { endpointId: endpoint.id, eventId: event.id } },
            create: { tenantId, endpointId: endpoint.id, eventId: event.id, eventType: event.type },
            update: {},
          });
          if (delivery.status !== 'SUCCEEDED') out.push({ endpoint, delivery });
        }
        return out;
      },
      { tenantId },
    );
    if (!targets.length) return;

    const payload: WebhookPayload = { id: event.id, type: event.type, tenantId, occurredAt: event.occurredAt, data: event.data };
    const failures: string[] = [];
    for (const { endpoint, delivery } of targets) {
      let secret: string;
      try {
        secret = this.crypto.decrypt(endpoint.secretEnc);
      } catch {
        failures.push(`${endpoint.id}: secret unreadable`);
        continue;
      }
      const result = await this.sender.send(endpoint.url, secret, payload);
      await this.db.tenant(
        (tx) =>
          tx.webhookDelivery.update({
            where: { id: delivery.id },
            data: {
              status: result.ok ? 'SUCCEEDED' : 'FAILED',
              attempts: { increment: 1 },
              responseCode: result.responseCode,
              durationMs: result.durationMs,
              error: result.error,
            },
          }),
        { tenantId },
      );
      if (!result.ok) failures.push(`${endpoint.id}: ${result.error}`);
    }
    if (failures.length) {
      this.logger.warn(`Webhook delivery failed for ${event.type} ${event.id}: ${failures.join('; ')}`);
      throw new Error(`Webhook delivery failed (${failures.length}/${targets.length}): ${failures.join('; ')}`.slice(0, 900));
    }
  }

  /** Summary used by the integrations catalog/connections and subscription usage. */
  async summary(tx: Tx, tenantId: string) {
    const [activeCount, totalCount, last, lastFailed] = await Promise.all([
      tx.webhookEndpoint.count({ where: { tenantId, isActive: true } }),
      tx.webhookEndpoint.count({ where: { tenantId } }),
      tx.webhookDelivery.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' } }),
      tx.webhookDelivery.findFirst({ where: { tenantId, status: 'FAILED' }, orderBy: { updatedAt: 'desc' } }),
    ]);
    const firstEndpoint = totalCount ? await tx.webhookEndpoint.findFirst({ where: { tenantId }, orderBy: { createdAt: 'asc' } }) : null;
    return { activeCount, totalCount, last, lastFailed, firstEndpoint };
  }
}
