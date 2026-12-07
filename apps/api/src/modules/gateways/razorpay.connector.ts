import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { IntegrationConnection } from '@prisma/client';
import {
  INTEGRATION_PROVIDER_BY_KEY,
  RAZORPAY_PROVIDER_KEY,
  RAZORPAY_WEBHOOK_EVENTS,
  razorpayConnectSchema,
  razorpayModeFromKeyId,
  type ConnectIntegrationInput,
  type RazorpayConnectResultDto,
} from '@splec/shared';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import type { Connector, ConnectorHealth } from '../platform/integrations/connector';
import { RazorpayApi, RazorpayApiError, type RazorpayCredentials } from './razorpay.api';
import { RazorpayConnections } from './razorpay-connections';
import { maskKeyId, razorpayWebhookUrl } from './razorpay.utils';

/**
 * Razorpay connector (beta): the company pastes its own API key pair + webhook secret. Keys are validated
 * against Razorpay, stored AES-256-GCM encrypted and never returned. One connection per company —
 * reconnecting replaces the keys in place so the webhook URL configured in Razorpay keeps working.
 */
@Injectable()
export class RazorpayConnector implements Connector {
  readonly key = RAZORPAY_PROVIDER_KEY;
  readonly provider = INTEGRATION_PROVIDER_BY_KEY[RAZORPAY_PROVIDER_KEY];

  constructor(
    private readonly db: Db,
    private readonly api: RazorpayApi,
    private readonly connections: RazorpayConnections,
    private readonly audit: AuditService,
  ) {}

  async connect(tenantId: string, input: ConnectIntegrationInput): Promise<RazorpayConnectResultDto> {
    const parsed = razorpayConnectSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException({
        message: parsed.error.issues[0]?.message ?? 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const { keyId, keySecret, webhookSecret } = parsed.data;
    const mode = razorpayModeFromKeyId(keyId)!;
    await this.validateKeys({ keyId, keySecret });
    const auth = requireAuth();

    return this.db.tenant(
      async (tx) => {
        // Serialise concurrent connects so a company never ends up with two Razorpay connections.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`razorpay-connect:${tenantId}`}))`;
        const existing = await tx.integrationConnection.findMany({
          where: { tenantId, provider: RAZORPAY_PROVIDER_KEY },
          orderBy: { createdAt: 'asc' },
        });
        const data = {
          status: 'CONNECTED' as const,
          displayName: `Razorpay · ${mode === 'live' ? 'Live' : 'Test'} mode`,
          config: { keyId, mode },
          credentialsEnc: this.connections.encryptSecrets({ keySecret, webhookSecret }),
          scopes: ['orders', 'payments', 'webhooks'],
          externalAccountId: maskKeyId(keyId),
          lastError: null,
          connectedById: auth.userId,
        };
        const [current, ...extra] = existing;
        let row: IntegrationConnection;
        if (current) {
          row = await tx.integrationConnection.update({ where: { id: current.id }, data });
          if (extra.length) {
            const ids = extra.map((x) => x.id);
            await tx.integrationConnection.updateMany({
              where: { tenantId, id: { in: ids } },
              data: { credentialsEnc: null, status: 'DISCONNECTED' },
            });
            await tx.integrationConnection.deleteMany({ where: { tenantId, id: { in: ids } } });
          }
          const previousKeyId = this.connections.keyIdOf(current);
          await this.audit.record(tx, {
            tenantId,
            action: 'integration.updated',
            entityType: 'integration_connection',
            entityId: current.id,
            summary: `Replaced Razorpay API keys and webhook secret (${razorpayModeFromKeyId(previousKeyId) ?? 'unknown'} → ${mode} mode)`,
            changes: {
              keyId: { from: maskKeyId(previousKeyId), to: maskKeyId(keyId) },
              mode: { from: razorpayModeFromKeyId(previousKeyId), to: mode },
              credentials: 'replaced',
            },
          });
        } else {
          row = await tx.integrationConnection.create({
            data: { tenantId, provider: RAZORPAY_PROVIDER_KEY, ...data },
          });
        }
        const user = await tx.user.findUnique({
          where: { id: auth.userId },
          select: { id: true, email: true, firstName: true, lastName: true },
        });
        const webhookUrl = razorpayWebhookUrl(row.id);
        return {
          provider: RAZORPAY_PROVIDER_KEY,
          next: 'connected' as const,
          url: '/integrations/razorpay',
          connection: this.connections.toConnectionDto(row, user),
          message: `Razorpay is connected in ${mode} mode. In Razorpay → Settings → Webhooks, add ${webhookUrl} with the same webhook secret and the events ${RAZORPAY_WEBHOOK_EVENTS.join(', ')}.`,
          mode,
          webhookUrl,
          webhookEvents: [...RAZORPAY_WEBHOOK_EVENTS],
        };
      },
      { tenantId },
    );
  }

  /** Razorpay API keys can't be revoked through the API — wipe the stored secrets (IntegrationsService then deletes the row). */
  async disconnect(connectionId: string): Promise<void> {
    const auth = requireAuth();
    await this.db.tenant((tx) =>
      tx.integrationConnection.updateMany({
        where: { id: connectionId, tenantId: auth.tenantId!, provider: RAZORPAY_PROVIDER_KEY },
        data: { credentialsEnc: null, status: 'DISCONNECTED' },
      }),
    );
  }

  async healthCheck(connectionId: string): Promise<ConnectorHealth> {
    const conn = await this.db.tenant(async (tx) => {
      const row = await tx.integrationConnection.findFirst({
        where: { id: connectionId, provider: RAZORPAY_PROVIDER_KEY },
      });
      return row ? this.connections.decode(row) : null;
    });
    if (!conn) return { ok: false, message: 'Razorpay is not connected' };
    try {
      await this.api.listOrders(conn, 1);
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        message: e instanceof RazorpayApiError ? e.message : 'Razorpay health check failed',
      };
    }
  }

  private async validateKeys(creds: RazorpayCredentials) {
    try {
      await this.api.listOrders(creds, 1);
    } catch (e) {
      if (!(e instanceof RazorpayApiError)) throw e;
      if (e.kind === 'auth') {
        throw new BadRequestException({
          message:
            'Razorpay rejected this Key ID / Key secret pair. Copy both again from Razorpay → Account & Settings → API keys (test and live keys differ).',
          code: 'INVALID_CREDENTIALS',
        });
      }
      if (e.kind === 'unavailable') {
        throw new ServiceUnavailableException({
          message: "Couldn't reach Razorpay to validate the keys. Please try again in a moment.",
          code: 'GATEWAY_UNAVAILABLE',
        });
      }
      throw new BadRequestException({
        message: `Razorpay couldn't validate these keys: ${e.message}`,
        code: 'INVALID_CREDENTIALS',
      });
    }
  }
}
