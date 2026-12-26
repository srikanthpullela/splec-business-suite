import { BadRequestException, Controller, ForbiddenException, Get, Header, HttpCode, Injectable, Post, Put, ServiceUnavailableException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { INTEGRATION_PROVIDER_BY_KEY, type ConnectIntegrationInput, type ConnectIntegrationResultDto } from '@splec/shared';
import { z } from 'zod';
import { RequirePermissions, requireAuth } from '../../../core/auth/auth.decorators';
import { AuditService } from '../../../core/audit/audit.service';
import { Db } from '../../../core/db/db.service';
import { ZBody } from '../../../core/validation/zod';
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
const secretSchema = z.string().regex(/^[a-f0-9]{64}$/, 'Enter the 64-character lowercase hexadecimal members secret.');
const storedSchema = connectSchema.extend({ memberSecret: secretSchema.optional() });
const memberSetupSchema = z.object({ secret: secretSchema }).strict();
const memberQuerySchema = z.object({ after: z.string().uuid().optional() }).strict();
const membersSchema = z.object({
  version: z.literal(1),
  generated_at: z.string().datetime({ offset: true }),
  members: z.array(z.object({
    id: z.string().uuid(),
    display_name: z.string().max(512).nullable(),
    sign_in_methods: z.array(z.enum(['email', 'google', 'apple', 'guest', 'other'])).max(5),
    last_sign_in_at: z.string().datetime({ offset: true }).nullable(),
    current_activity: z.enum(['unknown', 'recently_active']),
  }).strict()).max(50),
  next_cursor: z.string().uuid().nullable(),
}).strict();
type Credentials = z.infer<typeof storedSchema>;
const MAX_BYTES = 16_384;
const MAX_MEMBER_BYTES = 262_144;

function requireOwner() {
  const auth = requireAuth();
  if (!auth.isOwner || !auth.tenantId) throw new ForbiddenException('Only a company owner can manage or view WHERE members.');
  return auth;
}

@Injectable()
export class WhereConnector implements Connector {
  readonly key = 'where';
  readonly provider = INTEGRATION_PROVIDER_BY_KEY.where;

  constructor(private readonly db: Db, private readonly store: ConnectionStore, private readonly audit: AuditService) {}

  async connect(tenantId: string, input: ConnectIntegrationInput): Promise<ConnectIntegrationResultDto> {
    const auth = requireAuth();
    const credentials = parseConnectInput(connectSchema, input);
    await this.fetchMetrics(credentials);
    return this.db.tenant(async (tx) => {
      await this.store.lock(tx, tenantId, this.key);
      const existing = await this.store.find(tx, tenantId, this.key);
      if (!existing) await this.store.assertWithinPlanLimit(tx, tenantId);
      const previous = existing ? storedSchema.safeParse(this.store.decrypt<Credentials>(existing)) : null;
      const memberSecret = previous?.success && previous.data.projectRef === credentials.projectRef ? previous.data.memberSecret : undefined;
      if (memberSecret && memberSecret === credentials.secret) throw new BadRequestException('Use separate WHERE metrics and members secrets.');
      const data = {
        status: 'CONNECTED' as const,
        displayName: 'WHERE',
        config: {},
        credentialsEnc: this.store.encrypt({ ...credentials, ...(memberSecret ? { memberSecret } : {}) }),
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
    const parsed = storedSchema.safeParse(this.store.decrypt<Credentials>(connection));
    if (!parsed.success) throw new ServiceUnavailableException('WHERE credentials are unavailable. Reconnect WHERE.');
    const metrics = await this.fetchMetrics(parsed.data);
    const age = Date.now() - Date.parse(metrics.generated_at);
    return { status: 'ok' as const, stale: age > 5 * 60_000 || age < -60_000, metrics };
  }

  async memberStatus() {
    const auth = requireOwner();
    return this.db.tenant(async (tx) => {
      const connection = await this.store.find(tx, auth.tenantId!, this.key);
      const credentials = connection ? storedSchema.safeParse(this.store.decrypt<Credentials>(connection)) : null;
      if (connection && !credentials?.success) throw new ServiceUnavailableException('WHERE credentials are unavailable. Reconnect WHERE.');
      return { connected: !!connection, configured: !!credentials?.data?.memberSecret };
    });
  }

  async configureMembers(input: z.infer<typeof memberSetupSchema>) {
    const auth = requireOwner();
    const parsedInput = parseConnectInput(memberSetupSchema, input);
    const connection = await this.db.tenant((tx) => this.store.find(tx, auth.tenantId!, this.key));
    if (!connection) throw new BadRequestException('Connect WHERE metrics first.');
    const credentials = storedSchema.safeParse(this.store.decrypt<Credentials>(connection));
    if (!credentials.success) throw new ServiceUnavailableException('WHERE credentials are unavailable. Reconnect WHERE.');
    if (credentials.data.secret === parsedInput.secret) throw new BadRequestException('Use a separate WHERE members secret.');
    await this.fetchMembers(credentials.data.projectRef, parsedInput.secret);
    await this.db.tenant(async (tx) => {
      await this.store.lock(tx, auth.tenantId!, this.key);
      const current = await this.store.find(tx, auth.tenantId!, this.key);
      if (!current || current.id !== connection.id || current.credentialsEnc !== connection.credentialsEnc) {
        throw new BadRequestException('WHERE connection changed. Try again.');
      }
      await tx.integrationConnection.update({ where: { id: current.id }, data: { credentialsEnc: this.store.encrypt({ ...credentials.data, memberSecret: parsedInput.secret }) } });
      await this.audit.record(tx, { action: 'where.members_configured', entityType: 'integration_connection', entityId: current.id, summary: 'Configured WHERE member access', anonymous: true });
    });
    return { configured: true };
  }

  async members(input: z.infer<typeof memberQuerySchema>) {
    const auth = requireOwner();
    const { after } = parseConnectInput(memberQuerySchema, input);
    const connection = await this.db.tenant((tx) => this.store.find(tx, auth.tenantId!, this.key));
    if (!connection) throw new BadRequestException('Connect WHERE first.');
    const credentials = storedSchema.safeParse(this.store.decrypt<Credentials>(connection));
    if (!credentials.success || !credentials.data.memberSecret) throw new BadRequestException('Configure WHERE member access first.');
    const result = await this.fetchMembers(credentials.data.projectRef, credentials.data.memberSecret, after);
    await this.db.tenant(async (tx) => {
      await this.store.lock(tx, auth.tenantId!, this.key);
      const current = await this.store.find(tx, auth.tenantId!, this.key);
      if (!current || current.id !== connection.id || current.credentialsEnc !== connection.credentialsEnc) {
        throw new ServiceUnavailableException('WHERE connection changed. Try again.');
      }
      await this.audit.record(tx, { action: 'where.members_viewed', entityType: 'integration_connection', entityId: connection.id, summary: 'Viewed WHERE members', anonymous: true });
    });
    return result;
  }

  private fetchMembers(projectRef: string, secret: string, after?: string) {
    const query = after ? `?after=${encodeURIComponent(after)}` : '';
    return this.fetchJson(`https://${projectRef}.supabase.co/functions/v1/where-members${query}`, 'x-where-members-secret', secret, MAX_MEMBER_BYTES, membersSchema, 'WHERE members are unavailable or invalid. Check the connection, then retry.');
  }

  private async fetchMetrics(credentials: Credentials) {
    return this.fetchJson(`https://${credentials.projectRef}.supabase.co/functions/v1/where-metrics`, 'x-where-metrics-secret', credentials.secret, MAX_BYTES, metricsSchema, 'WHERE metrics are unavailable or invalid. Check the endpoint and connection, then retry.');
  }

  private async fetchJson<T extends z.ZodType>(url: string, header: string, secret: string, maxBytes: number, schema: T, errorMessage: string): Promise<z.output<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(url, {
        headers: { [header]: secret, accept: 'application/json' },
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
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error('WHERE response too large');
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      return schema.parse(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      throw new ServiceUnavailableException(errorMessage);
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

  @Get('members/status')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('integrations.view')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  memberStatus() { return this.where.memberStatus(); }

  @Put('members/configuration')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('integrations.manage')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  configureMembers(@ZBody(memberSetupSchema) body: z.infer<typeof memberSetupSchema>) { return this.where.configureMembers(body); }

  @Post('members/page')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('dashboard.view', 'integrations.view')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  members(@ZBody(memberQuerySchema) body: z.infer<typeof memberQuerySchema>) { return this.where.members(body); }
}
