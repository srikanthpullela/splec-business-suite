import { BadRequestException, Injectable } from '@nestjs/common';
import type { IntegrationConnection } from '@prisma/client';
import {
  INTEGRATION_PROVIDERS,
  INTEGRATION_PROVIDER_BY_KEY,
  type ConnectIntegrationInput,
  type ConnectIntegrationResultDto,
  type IntegrationCatalogItemDto,
  type IntegrationConnectionDto,
} from '@splec/shared';
import { AuditService } from '../../../core/audit/audit.service';
import { requireAuth } from '../../../core/auth/auth.decorators';
import { Db, type Tx } from '../../../core/db/db.service';
import { assertFound, notFound } from '../../../core/errors/app-errors';
import { EventsService } from '../../../core/events/events.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { ConnectorRegistry } from './connector-registry';

type UserLite = { id: string; email: string; firstName: string; lastName: string };

function toConnectionDto(c: IntegrationConnection, users: Map<string, UserLite>): IntegrationConnectionDto {
  const u = c.connectedById ? users.get(c.connectedById) : undefined;
  return {
    id: c.id,
    provider: c.provider,
    providerName: INTEGRATION_PROVIDER_BY_KEY[c.provider]?.name ?? c.provider,
    status: c.status,
    displayName: c.displayName,
    scopes: c.scopes,
    externalAccountId: c.externalAccountId,
    lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
    lastError: c.lastError,
    connectedBy: u ? { userId: u.id, name: `${u.firstName} ${u.lastName}`.trim(), email: u.email } : null,
    connectedAt: c.createdAt.toISOString(),
    synthetic: false,
    // Connectors with their own setup page (Razorpay, GitHub, Jira) are managed there.
    manageUrl: ['razorpay', 'github', 'jira', 'where'].includes(c.provider) ? `/integrations/${c.provider}` : null,
    summary: null,
  };
}

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly registry: ConnectorRegistry,
    private readonly webhooks: WebhooksService,
  ) {}

  /** Provider is connectable only if implemented (registered) AND not marked coming soon. */
  private isAvailable(key: string) {
    const p = INTEGRATION_PROVIDER_BY_KEY[key];
    return !!p && p.availability !== 'coming_soon' && this.registry.has(key);
  }

  catalog(): Promise<IntegrationCatalogItemDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const connections = await tx.integrationConnection.findMany({
        where: { tenantId: auth.tenantId!, status: { not: 'DISCONNECTED' } },
        orderBy: { updatedAt: 'desc' },
      });
      const wh = await this.webhooks.summary(tx, auth.tenantId!);
      return INTEGRATION_PROVIDERS.map((p): IntegrationCatalogItemDto => {
        const availability = this.isAvailable(p.key) ? p.availability : 'coming_soon';
        if (p.key === 'webhooks') {
          return { ...p, availability, connected: wh.activeCount > 0, connectionCount: wh.activeCount, lastError: wh.last?.status === 'FAILED' ? wh.last.error : null };
        }
        const mine = connections.filter((c) => c.provider === p.key);
        return {
          ...p,
          availability,
          connected: mine.some((c) => c.status === 'CONNECTED'),
          connectionCount: mine.length,
          lastError: mine.find((c) => c.status === 'ERROR')?.lastError ?? null,
        };
      });
    });
  }

  connections(): Promise<IntegrationConnectionDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.integrationConnection.findMany({ where: { tenantId: auth.tenantId! }, orderBy: { createdAt: 'desc' } });
      const users = await this.loadUsers(tx, rows.map((r) => r.connectedById));
      const items = rows.map((r) => toConnectionDto(r, users));
      const wh = await this.webhooks.summary(tx, auth.tenantId!);
      if (wh.totalCount > 0) {
        const creator = wh.firstEndpoint?.createdById ? (await this.loadUsers(tx, [wh.firstEndpoint.createdById])).get(wh.firstEndpoint.createdById) : undefined;
        const lastFailed = wh.last?.status === 'FAILED';
        items.unshift({
          id: 'webhooks',
          provider: 'webhooks',
          providerName: INTEGRATION_PROVIDER_BY_KEY.webhooks.name,
          status: wh.activeCount === 0 ? 'DISCONNECTED' : lastFailed ? 'ERROR' : 'CONNECTED',
          displayName: `${wh.activeCount} active endpoint${wh.activeCount === 1 ? '' : 's'}`,
          scopes: [],
          externalAccountId: null,
          lastSyncAt: wh.last?.updatedAt.toISOString() ?? null,
          lastError: lastFailed ? wh.last!.error : null,
          connectedBy: creator ? { userId: creator.id, name: `${creator.firstName} ${creator.lastName}`.trim(), email: creator.email } : null,
          connectedAt: (wh.firstEndpoint?.createdAt ?? new Date()).toISOString(),
          synthetic: true,
          manageUrl: '/integrations/webhooks',
          summary: wh.last ? `Last delivery ${wh.last.status.toLowerCase()}${wh.last.responseCode ? ` (HTTP ${wh.last.responseCode})` : ''}` : 'No deliveries yet',
        });
      }
      return items;
    });
  }

  async connect(providerKey: string, input: ConnectIntegrationInput): Promise<ConnectIntegrationResultDto> {
    const auth = requireAuth();
    const provider = INTEGRATION_PROVIDER_BY_KEY[providerKey];
    if (!provider) throw notFound('Integration');
    const connector = this.registry.get(providerKey);
    if (!connector || !this.isAvailable(providerKey)) {
      throw new BadRequestException({
        message: `${provider.name} is coming soon and cannot be connected yet. Outgoing webhooks are available today.`,
        code: 'NOT_AVAILABLE',
      });
    }
    const result = await connector.connect(auth.tenantId!, input);
    if (result.connection) {
      await this.db.tenant(async (tx) => {
        await this.audit.record(tx, { action: 'integration.connected', entityType: 'integration_connection', entityId: result.connection!.id, summary: `Connected ${provider.name}` });
        await this.events.publish(tx, 'integration.connected', { provider: providerKey, connectionId: result.connection!.id });
      });
    }
    return result;
  }

  async disconnect(id: string): Promise<void> {
    const auth = requireAuth();
    if (id === 'webhooks') {
      throw new BadRequestException({ message: 'Manage or delete webhook endpoints from the Webhooks page.', code: 'MANAGE_WEBHOOKS' });
    }
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Connection');
    const connection = await this.db.tenant(async (tx) =>
      assertFound(await tx.integrationConnection.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Connection'),
    );
    const connector = this.registry.get(connection.provider);
    if (connector) await connector.disconnect(connection.id);
    await this.db.tenant(async (tx) => {
      // Wipe credentials first so they never survive even if the delete were rolled back elsewhere.
      await tx.integrationConnection.update({ where: { id: connection.id }, data: { credentialsEnc: null, status: 'DISCONNECTED' } });
      await tx.integrationConnection.delete({ where: { id: connection.id } });
      const name = INTEGRATION_PROVIDER_BY_KEY[connection.provider]?.name ?? connection.provider;
      await this.audit.record(tx, { action: 'integration.disconnected', entityType: 'integration_connection', entityId: connection.id, summary: `Disconnected ${name}` });
      await this.events.publish(tx, 'integration.disconnected', { provider: connection.provider, connectionId: connection.id });
    });
  }

  private async loadUsers(tx: Tx, ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const users = unique.length ? await tx.user.findMany({ where: { id: { in: unique } }, select: { id: true, email: true, firstName: true, lastName: true } }) : [];
    return new Map(users.map((u) => [u.id, u]));
  }
}
