import { Injectable, Logger } from '@nestjs/common';
import type { IntegrationConnection, IntegrationStatus } from '@prisma/client';
import {
  INTEGRATION_PROVIDER_BY_KEY,
  RAZORPAY_PROVIDER_KEY,
  razorpayModeFromKeyId,
  type IntegrationConnectionDto,
  type RazorpayMode,
} from '@splec/shared';
import { AuditService } from '../../core/audit/audit.service';
import { CryptoService } from '../../core/crypto/crypto.service';
import type { Tx } from '../../core/db/db.service';
import { EventsService } from '../../core/events/events.service';
import { maskKeyId } from './razorpay.utils';

/** A company's Razorpay connection with decrypted secrets — server-side use only, never serialised. */
export interface RazorpayConnection {
  id: string;
  tenantId: string;
  status: IntegrationStatus;
  keyId: string;
  mode: RazorpayMode;
  keySecret: string;
  webhookSecret: string;
  /** Changes when keys are replaced — orders created before that belong to the previous key pair. */
  updatedAt: Date;
}

interface StoredSecrets {
  keySecret: string;
  webhookSecret: string;
}

/** Reads, decrypts and maps the per-company Razorpay credentials stored in `integration_connections`. */
@Injectable()
export class RazorpayConnections {
  private readonly logger = new Logger('Razorpay');

  constructor(
    private readonly crypto: CryptoService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  /** The company's Razorpay connection (one per company), or null when not connected. */
  async forTenant(tx: Tx, tenantId: string): Promise<RazorpayConnection | null> {
    const row = await tx.integrationConnection.findFirst({
      where: {
        tenantId,
        provider: RAZORPAY_PROVIDER_KEY,
        status: { not: 'DISCONNECTED' },
        credentialsEnc: { not: null },
      },
      orderBy: { createdAt: 'asc' },
    });
    return row ? this.decode(row) : null;
  }

  decode(row: IntegrationConnection): RazorpayConnection | null {
    if (!row.credentialsEnc || row.provider !== RAZORPAY_PROVIDER_KEY) return null;
    const keyId = this.keyIdOf(row);
    const mode = razorpayModeFromKeyId(keyId);
    let secrets: Partial<StoredSecrets>;
    try {
      secrets = JSON.parse(this.crypto.decrypt(row.credentialsEnc)) as Partial<StoredSecrets>;
    } catch {
      this.logger.error(`Stored Razorpay credentials for connection ${row.id} could not be decrypted`);
      return null;
    }
    if (!keyId || !mode || typeof secrets.keySecret !== 'string' || typeof secrets.webhookSecret !== 'string')
      return null;
    return {
      id: row.id,
      tenantId: row.tenantId,
      status: row.status,
      keyId,
      mode,
      keySecret: secrets.keySecret,
      webhookSecret: secrets.webhookSecret,
      updatedAt: row.updatedAt,
    };
  }

  encryptSecrets(secrets: StoredSecrets): string {
    return this.crypto.encrypt(
      JSON.stringify({ keySecret: secrets.keySecret, webhookSecret: secrets.webhookSecret }),
    );
  }

  keyIdOf(row: Pick<IntegrationConnection, 'config'>): string {
    const config = (row.config ?? {}) as { keyId?: unknown };
    return typeof config.keyId === 'string' ? config.keyId : '';
  }

  /**
   * Flags the connection when Razorpay rejects the stored keys (revoked or regenerated in the dashboard) so
   * admins see "Needs attention"; publishes `integration.error` once per transition.
   */
  async markKeysRejected(tx: Tx, conn: RazorpayConnection, detail: string) {
    const message =
      `Razorpay rejected the stored API keys (${detail}). Reconnect with a valid key pair.`.slice(0, 500);
    const res = await tx.integrationConnection.updateMany({
      where: { id: conn.id, tenantId: conn.tenantId, status: 'CONNECTED' },
      data: { status: 'ERROR', lastError: message },
    });
    if (res.count === 1) {
      await this.audit.record(tx, {
        tenantId: conn.tenantId,
        action: 'integration.error',
        entityType: 'integration_connection',
        entityId: conn.id,
        summary: 'Razorpay rejected the stored API keys — online payment paused until the keys are replaced',
        changes: { status: { from: 'CONNECTED', to: 'ERROR' } },
      });
      await this.events.publish(
        tx,
        'integration.error',
        { provider: RAZORPAY_PROVIDER_KEY, connectionId: conn.id, error: message },
        { tenantId: conn.tenantId },
      );
    }
  }

  toConnectionDto(
    row: IntegrationConnection,
    connectedBy: { id: string; email: string; firstName: string; lastName: string } | null,
  ): IntegrationConnectionDto {
    return {
      id: row.id,
      provider: row.provider,
      providerName: INTEGRATION_PROVIDER_BY_KEY[row.provider]?.name ?? row.provider,
      status: row.status,
      displayName: row.displayName,
      scopes: row.scopes,
      externalAccountId: row.externalAccountId,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      lastError: row.lastError,
      connectedBy: connectedBy
        ? {
            userId: connectedBy.id,
            name: `${connectedBy.firstName} ${connectedBy.lastName}`.trim(),
            email: connectedBy.email,
          }
        : null,
      connectedAt: row.createdAt.toISOString(),
      synthetic: false,
      manageUrl: '/integrations/razorpay',
      summary: `${razorpayModeFromKeyId(this.keyIdOf(row)) === 'live' ? 'Live' : 'Test'} mode · ${maskKeyId(this.keyIdOf(row))}`,
    };
  }
}
