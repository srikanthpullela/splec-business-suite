import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type SubscriptionStatus, type TenantStatus } from '@prisma/client';
import {
  platformAuditQuerySchema,
  platformTenantQuerySchema,
  updatePlanSchema,
  updatePlatformTenantSchema,
  type Paginated,
  type PlanDto,
  type PlatformAuditLogDto,
  type PlatformOverviewDto,
  type PlatformTenantDto,
} from '@splec/shared';
import type { z } from 'zod';
import { paginated, pageArgs } from '../../../common/pagination';
import { money } from '../../../common/serialize';
import { requireAuth } from '../../../core/auth/auth.decorators';
import { requestContext } from '../../../core/context/request-context';
import { Db, type Tx } from '../../../core/db/db.service';
import { loadEnv } from '../../../core/config/env';
import { assertFound } from '../../../core/errors/app-errors';
import { isFreePlan, toPlanDto } from '../subscription/plan.mapper';

type TenantQuery = z.output<typeof platformTenantQuerySchema>;
type UpdateTenant = z.output<typeof updatePlatformTenantSchema>;
type UpdatePlan = z.output<typeof updatePlanSchema>;
type AuditQuery = z.output<typeof platformAuditQuerySchema>;

const DAY_MS = 86_400_000;

const tenantSelect = {
  id: true,
  name: true,
  slug: true,
  status: true,
  isDemo: true,
  createdAt: true,
  subscription: { select: { status: true, billingCycle: true, trialEndsAt: true, plan: { select: { key: true, name: true } } } },
  memberships: { where: { isOwner: true }, take: 1, select: { user: { select: { email: true } } } },
  _count: { select: { memberships: { where: { status: 'ACTIVE' } }, projects: { where: { deletedAt: null } } } },
} satisfies Prisma.TenantSelect;

type TenantRow = Prisma.TenantGetPayload<{ select: typeof tenantSelect }>;

const toTenantDto = (t: TenantRow): PlatformTenantDto => ({
  id: t.id,
  name: t.name,
  slug: t.slug,
  status: t.status,
  isDemo: t.isDemo,
  createdAt: t.createdAt.toISOString(),
  plan: t.subscription ? { key: t.subscription.plan.key, name: t.subscription.plan.name } : null,
  subscriptionStatus: t.subscription?.status ?? null,
  billingCycle: t.subscription?.billingCycle ?? null,
  trialEndsAt: t.subscription?.trialEndsAt?.toISOString() ?? null,
  memberCount: t._count.memberships,
  projectCount: t._count.projects,
  ownerEmail: t.memberships[0]?.user.email ?? null,
});

/**
 * Platform Super Admin console. Works only with tenant METADATA and aggregate COUNTS —
 * never reads or returns company business records (clients, invoices, tasks, …).
 */
@Injectable()
export class PlatformAdminService {
  constructor(private readonly db: Db) {}

  private async log(tx: Tx, action: string, targetType: string, targetId: string, data: Prisma.InputJsonValue) {
    const ctx = requestContext();
    await tx.platformAuditLog.create({ data: { actorUserId: ctx.auth?.userId ?? null, action, targetType, targetId, data, ip: ctx.ip ?? null } });
  }

  overview(): Promise<PlatformOverviewDto> {
    return this.db.system('platform admin: overview aggregates', async (tx) => {
      const now = new Date();
      const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
      const [byStatus, monthly, subs, plans, expiring, churned, totalUsers] = await Promise.all([
        tx.tenant.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
        tx.$queryRaw<{ month: string; count: bigint }[]>`
          SELECT to_char(date_trunc('month', created_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month, count(*)::bigint AS count
          FROM tenants WHERE deleted_at IS NULL AND created_at >= ${since} GROUP BY 1`,
        tx.subscription.findMany({ where: { tenant: { deletedAt: null } }, select: { planId: true, status: true, billingCycle: true } }),
        tx.plan.findMany({ orderBy: { sortOrder: 'asc' } }),
        tx.subscription.count({ where: { status: 'TRIALING', trialEndsAt: { gte: now, lte: new Date(now.getTime() + 7 * DAY_MS) }, tenant: { deletedAt: null } } }),
        tx.subscription.count({ where: { status: 'CANCELLED', tenant: { deletedAt: null } } }),
        tx.user.count(),
      ]);

      const months: { month: string; count: number }[] = [];
      for (let i = 0; i < 12; i++) {
        const d = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + i, 1));
        const key = d.toISOString().slice(0, 7);
        months.push({ month: key, count: Number(monthly.find((m) => m.month === key)?.count ?? 0) });
      }

      const planById = new Map(plans.map((p) => [p.id, p]));
      const subsByStatus: Record<string, number> = {};
      const byPlan = new Map<string, number>();
      let mrr = new Prisma.Decimal(0);
      for (const s of subs) {
        subsByStatus[s.status] = (subsByStatus[s.status] ?? 0) + 1;
        byPlan.set(s.planId, (byPlan.get(s.planId) ?? 0) + 1);
        const plan = planById.get(s.planId);
        if (s.status !== 'ACTIVE' || !plan) continue;
        if (s.billingCycle === 'YEARLY' && plan.priceYearly) mrr = mrr.plus(plan.priceYearly.div(12));
        else if (plan.priceMonthly) mrr = mrr.plus(plan.priceMonthly);
      }
      // The whole database (every company's records and files) and how much of it is uploaded files.
      const [[database], files] = await Promise.all([
        tx.$queryRaw<{ size: bigint }[]>`SELECT pg_database_size(current_database())::bigint AS size`,
        Promise.all([tx.documentVersion.aggregate({ _sum: { size: true } }), tx.ideaImage.aggregate({ _sum: { size: true } }), tx.attachment.aggregate({ _sum: { size: true } })]),
      ]);
      const tenantsByStatus = Object.fromEntries(byStatus.map((r) => [r.status, r._count._all]));
      return {
        tenants: { total: byStatus.reduce((n, r) => n + r._count._all, 0), byStatus: tenantsByStatus },
        database: {
          used: Number(database.size),
          limit: loadEnv().DATABASE_STORAGE_LIMIT_MB * 1024 * 1024,
          files: files.reduce((n, f) => n + (f._sum.size ?? 0), 0),
        },
        newTenantsByMonth: months,
        subscriptions: {
          byPlan: plans.map((p) => ({ planKey: p.key, planName: p.name, count: byPlan.get(p.id) ?? 0 })),
          byStatus: subsByStatus,
        },
        mrrEstimate: {
          amount: money(mrr)!,
          currency: 'INR',
          label: 'Estimate: list price of ACTIVE paid subscriptions (yearly ÷ 12). Excludes discounts, taxes and trials.',
        },
        trialsExpiringIn7Days: expiring,
        churned,
        totalUsers,
      };
    });
  }

  tenants(q: TenantQuery): Promise<Paginated<PlatformTenantDto>> {
    return this.db.system('platform admin: list tenants (metadata only)', async (tx) => {
      const where: Prisma.TenantWhereInput = {
        deletedAt: null,
        ...(q.status && { status: q.status }),
        ...(q.planKey && { subscription: { plan: { key: q.planKey } } }),
        ...(q.q && { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { slug: { contains: q.q, mode: 'insensitive' } }] }),
      };
      const [rows, total] = await Promise.all([
        tx.tenant.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          ...pageArgs(q),
          select: tenantSelect,
        }),
        tx.tenant.count({ where }),
      ]);
      return paginated(
        rows.map(toTenantDto),
        total,
        q,
      );
    });
  }

  async updateTenant(id: string, input: UpdateTenant): Promise<PlatformTenantDto> {
    requireAuth();
    await this.db.system('platform admin: update tenant status/plan', async (tx) => {
      const tenant = assertFound(await tx.tenant.findFirst({ where: { id, deletedAt: null }, include: { subscription: { include: { plan: true } } } }), 'Company');
      const sub = tenant.subscription;
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const subData: Prisma.SubscriptionUpdateInput = {};
      let tenantStatus: TenantStatus | undefined = input.status;
      let subStatus: SubscriptionStatus | undefined = input.subscriptionStatus;

      if ((input.planKey || input.subscriptionStatus || input.extendTrialDays) && !sub) {
        throw new BadRequestException({ message: 'This company has no subscription record', code: 'NO_SUBSCRIPTION' });
      }

      if (input.planKey && sub && input.planKey !== sub.plan.key) {
        const plan = await tx.plan.findUnique({ where: { key: input.planKey } });
        if (!plan) throw new BadRequestException({ message: `Unknown plan ${input.planKey}`, code: 'VALIDATION_ERROR' });
        const now = new Date();
        const end = isFreePlan(plan) ? null : new Date(now);
        if (end) sub.billingCycle === 'YEARLY' ? end.setUTCFullYear(end.getUTCFullYear() + 1) : end.setUTCMonth(end.getUTCMonth() + 1);
        subData.plan = { connect: { id: plan.id } };
        subData.currentPeriodStart = now;
        subData.currentPeriodEnd = end;
        subData.trialEndsAt = null;
        subData.provider = 'manual';
        subStatus ??= 'ACTIVE';
        changes.plan = { from: sub.plan.key, to: plan.key };
      }

      if (input.extendTrialDays && sub) {
        const base = sub.trialEndsAt && sub.trialEndsAt > new Date() ? sub.trialEndsAt : new Date();
        const trialEndsAt = new Date(base.getTime() + input.extendTrialDays * DAY_MS);
        subData.trialEndsAt = trialEndsAt;
        if (!input.subscriptionStatus && (sub.status === 'TRIALING' || sub.status === 'EXPIRED')) subStatus = 'TRIALING';
        changes.trialEndsAt = { from: sub.trialEndsAt?.toISOString() ?? null, to: trialEndsAt.toISOString() };
      }

      if (tenantStatus === 'CANCELLED' && !input.subscriptionStatus && sub) subStatus = 'CANCELLED';
      if (subStatus && sub && subStatus !== sub.status) {
        subData.status = subStatus;
        changes.subscriptionStatus = { from: sub.status, to: subStatus };
        if (!tenantStatus && tenant.status !== 'SUSPENDED') {
          if (subStatus === 'ACTIVE' && (tenant.status === 'TRIAL' || tenant.status === 'PAST_DUE')) tenantStatus = 'ACTIVE';
          if (subStatus === 'PAST_DUE') tenantStatus = 'PAST_DUE';
        }
      }
      if (tenantStatus && tenantStatus !== tenant.status) {
        await tx.tenant.update({ where: { id }, data: { status: tenantStatus } });
        changes.status = { from: tenant.status, to: tenantStatus };
      }
      if (sub && Object.keys(subData).length) await tx.subscription.update({ where: { id: sub.id }, data: subData });
      await this.log(tx, 'tenant.updated', 'tenant', id, { tenantName: tenant.name, request: input, changes } as Prisma.InputJsonObject);
    });
    return this.tenantById(id);
  }

  private tenantById(id: string): Promise<PlatformTenantDto> {
    return this.db.system('platform admin: read tenant metadata', async (tx) =>
      toTenantDto(assertFound(await tx.tenant.findUnique({ where: { id }, select: tenantSelect }), 'Company')),
    );
  }

  plans(): Promise<PlanDto[]> {
    return this.db.system('platform admin: list plans', async (tx) => (await tx.plan.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] })).map(toPlanDto));
  }

  updatePlan(id: string, input: UpdatePlan): Promise<PlanDto> {
    return this.db.system('platform admin: update plan', async (tx) => {
      const before = assertFound(await tx.plan.findUnique({ where: { id } }), 'Plan');
      if (before.key === 'free' && ((input.priceMonthly ?? 0) > 0 || (input.priceYearly ?? 0) > 0)) {
        throw new BadRequestException({ message: 'The Free plan must stay free', code: 'VALIDATION_ERROR' });
      }
      if (before.key === 'free' && input.isPublic === false) {
        throw new BadRequestException({ message: 'The Free plan must stay public', code: 'VALIDATION_ERROR' });
      }
      const data: Prisma.PlanUpdateInput = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.priceMonthly !== undefined && { priceMonthly: input.priceMonthly === null ? null : new Prisma.Decimal(input.priceMonthly) }),
        ...(input.priceYearly !== undefined && { priceYearly: input.priceYearly === null ? null : new Prisma.Decimal(input.priceYearly) }),
        ...(input.limits !== undefined && { limits: input.limits as Prisma.InputJsonObject }),
        ...(input.highlights !== undefined && { highlights: input.highlights }),
        ...(input.isPublic !== undefined && { isPublic: input.isPublic }),
      };
      const after = await tx.plan.update({ where: { id }, data });
      const b = toPlanDto(before);
      const a = toPlanDto(after);
      const changes = Object.fromEntries(
        (Object.keys(input) as (keyof PlanDto)[])
          .filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]))
          .map((k) => [k, { from: b[k], to: a[k] }]),
      );
      await this.log(tx, 'plan.updated', 'plan', id, { planKey: after.key, changes } as Prisma.InputJsonObject);
      return a;
    });
  }

  auditLogs(q: AuditQuery): Promise<Paginated<PlatformAuditLogDto>> {
    return this.db.system('platform admin: read platform audit log', async (tx) => {
      const where: Prisma.PlatformAuditLogWhereInput = q.q
        ? { OR: [{ action: { contains: q.q, mode: 'insensitive' } }, { targetId: q.q.match(/^[0-9a-f-]{36}$/i) ? q.q : undefined }] }
        : {};
      const [rows, total] = await Promise.all([
        tx.platformAuditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
        tx.platformAuditLog.count({ where }),
      ]);
      const actorIds = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
      const actors = actorIds.length ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } }) : [];
      const byId = new Map(actors.map((a) => [a.id, a]));
      return paginated(
        rows.map((r) => ({
          id: r.id,
          action: r.action,
          targetType: r.targetType,
          targetId: r.targetId,
          data: r.data,
          ip: r.ip,
          actor: r.actorUserId && byId.get(r.actorUserId) ? { userId: r.actorUserId, email: byId.get(r.actorUserId)!.email } : null,
          createdAt: r.createdAt.toISOString(),
        })),
        total,
        q,
      );
    });
  }
}
