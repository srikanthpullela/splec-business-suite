import { Controller, Get, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { INTEGRATION_PROVIDER_BY_KEY, type ConnectIntegrationInput, type ConnectIntegrationResultDto } from '@splec/shared';
import { z } from 'zod';
import { RequirePermissions, requireAuth } from '../../../core/auth/auth.decorators';
import { Db } from '../../../core/db/db.service';
import type { Connector } from '../../platform/integrations/connector';
import { ConnectionStore } from '../connection-store';
import { parseConnectInput } from '../validation';

const connectSchema = z.object({
  projectRef: z.string().regex(/^[a-z0-9]{20}$/, 'Enter the 20-character Supabase project reference.'),
  secret: z.string().regex(/^[a-f0-9]{64}$/, 'Enter the 64-character lowercase hexadecimal metrics secret.'),
}).strict();
const metricsSchema = z.object({
  version: z.literal(1),
  generated_at: z.string().datetime({ offset: true }),
  profiles: z.number().int().nonnegative().safe(),
  active_trips: z.number().int().nonnegative().safe(),
  active_trip_memberships: z.number().int().nonnegative().safe(),
  active_trip_members: z.number().int().nonnegative().safe(),
});
type Credentials = { projectRef: string; secret: string };
const MAX_BYTES = 16_384;

@Injectable()
export class WhereConnector implements Connector {
  readonly key = 'where';
  readonly provider = INTEGRATION_PROVIDER_BY_KEY.where;

  constructor(private readonly db: Db, private readonly store: ConnectionStore) {}

  async connect(tenantId: string, input: ConnectIntegrationInput): Promise<ConnectIntegrationResultDto> {
    const auth = requireAuth();
    const credentials = parseConnectInput(connectSchema, input);
    await this.fetchMetrics(credentials);
    return this.db.tenant(async (tx) => {
      await this.store.lock(tx, tenantId, this.key);
      const existing = await this.store.find(tx, tenantId, this.key);
      if (!existing) await this.store.assertWithinPlanLimit(tx, tenantId);
      const data = {
        status: 'CONNECTED' as const,
        displayName: 'WHERE',
        config: {},
        credentialsEnc: this.store.encrypt(credentials),
        lastError: null,
      };
      const row = existing
        ? await tx.integrationConnection.update({ where: { id: existing.id }, data })
        : await tx.integrationConnection.create({ data: { ...data, tenantId, provider: this.key, connectedById: auth.userId } });
      return { provider: this.key, next: 'connected', url: '/integrations/where', connection: await this.store.toConnectionDto(tx, row), message: 'WHERE connected.' };
    });
  }

  async disconnect(): Promise<void> {
    // The integrations service deletes the tenant-scoped connection and its encrypted credentials.
  }

  async status() {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const connection = await this.store.find(tx, auth.tenantId!, this.key);
      return { connection: connection ? await this.store.toConnectionDto(tx, connection) : null };
    });
  }

  async metrics() {
    const auth = requireAuth();
    const connection = await this.db.tenant((tx) => this.store.find(tx, auth.tenantId!, this.key));
    if (!connection) return { status: 'unconfigured' as const };
    const parsed = connectSchema.safeParse(this.store.decrypt<Credentials>(connection));
    if (!parsed.success) throw new ServiceUnavailableException('WHERE credentials are unavailable. Reconnect WHERE.');
    const metrics = await this.fetchMetrics(parsed.data);
    const age = Date.now() - Date.parse(metrics.generated_at);
    return { status: 'ok' as const, stale: age > 5 * 60_000 || age < -60_000, metrics };
  }

  private async fetchMetrics(credentials: Credentials) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(`https://${credentials.projectRef}.supabase.co/functions/v1/where-metrics`, {
        headers: { 'x-where-metrics-secret': credentials.secret, accept: 'application/json' },
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error('WHERE endpoint unavailable');
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BYTES) {
          await reader.cancel();
          throw new Error('WHERE response too large');
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      return metricsSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      throw new ServiceUnavailableException('WHERE metrics are unavailable or invalid. Check the endpoint and connection, then retry.');
    } finally {
      clearTimeout(timer);
    }
  }
}

@Controller('integrations/where')
export class WhereController {
  constructor(private readonly where: WhereConnector) {}

  @Get('status')
  @RequirePermissions('integrations.view')
  status() { return this.where.status(); }

  @Get('metrics')
  @RequirePermissions('dashboard.view', 'integrations.view')
  metrics() { return this.where.metrics(); }
}
