import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { IntegrationConnection, Prisma } from '@prisma/client';
import { INTEGRATION_PROVIDER_BY_KEY, type IntegrationConnectionDto } from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { CryptoService } from '../../core/crypto/crypto.service';
import { Db, type Tx } from '../../core/db/db.service';
import { EventsService } from '../../core/events/events.service';
import { planLimits } from '../platform/subscription/plan.mapper';
import { SubscriptionService } from '../platform/subscription/subscription.service';

type UserLite = { id: string; email: string; firstName: string; lastName: string };

/** Loads, decrypts and updates a tenant's GitHub/Jira connection. Credentials never leave this layer. */
@Injectable()
export class ConnectionStore {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly events: EventsService,
  ) {}

  /** The tenant's live connection for `provider` (one per tenant). */
  find(tx: Tx, tenantId: string, provider: string) {
    return tx.integrationConnection.findFirst({ where: { tenantId, provider, status: { not: 'DISCONNECTED' } }, orderBy: { createdAt: 'asc' } });
  }

  /** Serialises concurrent connects for the same tenant + provider (no unique constraint exists). */
  async lock(tx: Tx, tenantId: string, provider: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`integration:${tenantId}:${provider}`}))`;
  }

  /** SaaS plan limit for new connections: `plan.limits.integrations` counts connections + active webhook endpoints. */
  async assertWithinPlanLimit(tx: Tx, tenantId: string) {
    const sub = await tx.subscription.findUnique({ where: { tenantId }, include: { plan: true } });
    const limit = sub ? planLimits(sub.plan).integrations : null;
    if (limit === null) return;
    const { integrations } = await SubscriptionService.usage(tx, tenantId);
    if (integrations >= limit) {
      throw new ForbiddenException({
        message: `Your plan allows ${limit} integration${limit === 1 ? '' : 's'} (connections + active webhook endpoints). Upgrade your plan or remove one first.`,
        code: 'PLAN_LIMIT',
      });
    }
  }

  encrypt(credentials: Record<string, string>): string {
    return this.crypto.encrypt(JSON.stringify(credentials));
  }

  decrypt<T extends Record<string, string>>(connection: Pick<IntegrationConnection, 'credentialsEnc'>): T | null {
    if (!connection.credentialsEnc) return null;
    try {
      return JSON.parse(this.crypto.decrypt(connection.credentialsEnc)) as T;
    } catch {
      return null;
    }
  }

  /** Current tenant's connection with decrypted credentials, or 400 NOT_CONNECTED. */
  async require<T extends Record<string, string>>(provider: string): Promise<{ connection: IntegrationConnection; credentials: T }> {
    const auth = requireAuth();
    const connection = await this.db.tenant((tx) => this.find(tx, auth.tenantId!, provider));
    const credentials = connection ? this.decrypt<T>(connection) : null;
    if (!connection || !credentials) {
      const name = INTEGRATION_PROVIDER_BY_KEY[provider]?.name ?? provider;
      throw new BadRequestException({ message: `Connect ${name} first.`, code: 'NOT_CONNECTED' });
    }
    return { connection, credentials };
  }

  /** Records a failure on the connection (status ERROR + lastError) and publishes `integration.error`. */
  async recordError(connection: Pick<IntegrationConnection, 'id' | 'tenantId' | 'provider'>, error: string) {
    await this.db.tenant(
      async (tx) => {
        await tx.integrationConnection.updateMany({ where: { id: connection.id, tenantId: connection.tenantId }, data: { status: 'ERROR', lastError: error.slice(0, 500) } });
        await this.events.publish(tx, 'integration.error', { connectionId: connection.id, provider: connection.provider, error: error.slice(0, 500) }, { tenantId: connection.tenantId });
      },
      { tenantId: connection.tenantId },
    );
  }

  /** Clears a previous error after a successful call. */
  async recordSuccess(tx: Tx, connection: Pick<IntegrationConnection, 'id' | 'tenantId'>, data: Prisma.IntegrationConnectionUpdateManyMutationInput = {}) {
    await tx.integrationConnection.updateMany({ where: { id: connection.id, tenantId: connection.tenantId }, data: { status: 'CONNECTED', lastError: null, ...data } });
  }

  async connectedByName(tx: Tx, userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const u = await tx.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}`.trim() : null;
  }

  /** Same shape as the platform's connection list (never includes credentials). */
  async toConnectionDto(tx: Tx, c: IntegrationConnection): Promise<IntegrationConnectionDto> {
    const u: UserLite | null = c.connectedById
      ? await tx.user.findUnique({ where: { id: c.connectedById }, select: { id: true, email: true, firstName: true, lastName: true } })
      : null;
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
      manageUrl: `/integrations/${c.provider}`,
      summary: null,
    };
  }
}

/** Reads a string property from a JSON column. */
export function jsonStr(data: Prisma.JsonValue | null | undefined, key: string): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const v = (data as Record<string, unknown>)[key];
  return typeof v === 'string' && v.length ? v : null;
}

export function jsonNum(data: Prisma.JsonValue | null | undefined, key: string): number | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const v = (data as Record<string, unknown>)[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function jsonObj(data: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

/** True for Prisma unique-constraint violations. */
export function isUniqueViolation(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'P2002';
}
