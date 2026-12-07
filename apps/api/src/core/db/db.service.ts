import { ForbiddenException, Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma } from '@prisma/client';
import { requestContext } from '../context/request-context';
import { PrismaService } from './prisma.service';

export type Tx = Prisma.TransactionClient;

interface TxScope {
  tx: Tx;
  tenantId: string | null;
  system: boolean;
}

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

/**
 * Tenant-aware database access.
 *
 * Every tenant-scoped operation runs inside a transaction that first sets the
 * transaction-local settings used by PostgreSQL Row-Level Security policies
 * (prisma/sql/rls.sql). Queries made outside such a transaction see no tenant rows.
 *
 * Nested calls for the same tenant reuse the open transaction (via AsyncLocalStorage),
 * so services can compose freely and remain atomic.
 */
@Injectable()
export class Db {
  private readonly scope = new AsyncLocalStorage<TxScope>();

  constructor(readonly prisma: PrismaService) {}

  /** Run `fn` in a transaction scoped to the request's active company (or an explicit tenant). */
  async tenant<T>(fn: (tx: Tx) => Promise<T>, opts?: { tenantId?: string; userId?: string }): Promise<T> {
    const auth = requestContext().auth;
    const tenantId = opts?.tenantId ?? auth?.tenantId ?? null;
    if (!tenantId) throw new ForbiddenException({ message: 'No active company selected', code: 'NO_ACTIVE_TENANT' });
    const current = this.scope.getStore();
    if (current && !current.system && current.tenantId === tenantId) return fn(current.tx);
    const userId = opts?.userId ?? auth?.userId ?? '';
    return this.prisma.$transaction(async (tx) => {
      await Db.setContext(tx, { tenantId, userId });
      return this.scope.run({ tx, tenantId, system: false }, () => fn(tx));
    }, TX_OPTIONS);
  }

  /**
   * User-scoped transaction without a company: lets a signed-in user read their own
   * memberships across companies (membership_self_read policy).
   */
  async user<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await Db.setContext(tx, { tenantId: null, userId });
      return this.scope.run({ tx, tenantId: null, system: false }, () => fn(tx));
    }, TX_OPTIONS);
  }

  /**
   * System context — bypasses tenant RLS. Only for audited platform/system jobs
   * (outbox dispatcher, platform admin aggregates, token lookups). `reason` is required
   * so every use is greppable and reviewable.
   */
  async system<T>(reason: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!reason) throw new Error('System context requires a reason');
    const current = this.scope.getStore();
    if (current?.system) return fn(current.tx);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.system_context', 'on', true)`;
      return this.scope.run({ tx, tenantId: null, system: true }, () => fn(tx));
    }, TX_OPTIONS);
  }

  /** Plain transaction for global tables (users, sessions, plans…). Use `setContext` to enter a tenant. */
  async transaction<T>(fn: (tx: Tx) => Promise<T>, opts?: { timeoutMs?: number }): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => this.scope.run({ tx, tenantId: null, system: false }, () => fn(tx)),
      { ...TX_OPTIONS, timeout: opts?.timeoutMs ?? TX_OPTIONS.timeout },
    );
  }

  /** Sets RLS context on an open transaction (e.g. right after creating a new tenant). */
  static async setContext(tx: Tx, ctx: { tenantId: string | null; userId?: string | null }) {
    await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${ctx.tenantId ?? ''}, true), set_config('app.current_user_id', ${ctx.userId ?? ''}, true)`;
  }
}
