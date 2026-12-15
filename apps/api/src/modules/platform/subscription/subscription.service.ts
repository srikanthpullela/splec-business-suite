import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  type ChangePlanInput,
  type PlanDto,
  type PlanLimitViolation,
  type PlanLimits,
  type StorageUsageDto,
  type SubscriptionDto,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../../common/members';
import { AuditService } from '../../../core/audit/audit.service';
import { requireAuth } from '../../../core/auth/auth.decorators';
import { Db, type Tx } from '../../../core/db/db.service';
import { assertFound, notFound } from '../../../core/errors/app-errors';
import { formatBytes, storageBreakdown, storageLimit, storageLimitBytes, storageUsedBytes } from '../../../core/files/storage';
import { isFreePlan, planLimits, toPlanDto } from './plan.mapper';

const DAY_MS = 86_400_000;
const GB = 1024 ** 3;
export const PAYMENT_COMING_SOON =
  'Online payment for Elqyra plans is coming soon. Contact info@elqyra.com or ask the platform admin to change your plan.';
const RESOURCE_LABELS: Record<keyof PlanLimits, string> = {
  employees: 'team members',
  projects: 'active projects',
  integrations: 'integrations (connections + active webhook endpoints)',
  storageGb: 'GB of storage',
};

export interface TenantUsage {
  employees: number;
  projects: number;
  integrations: number;
  storageGb: number;
  storageBytes: number;
}

/** Tenant-side view of the company's Elqyra subscription (platform billing — not the company's own invoicing). */
@Injectable()
export class SubscriptionService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async plans(): Promise<PlanDto[]> {
    const rows = await this.db.prisma.plan.findMany({ where: { isPublic: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(toPlanDto);
  }

  static async usage(tx: Tx, tenantId: string): Promise<TenantUsage> {
    const [employees, projects, connections, endpoints, storageBytes] = await Promise.all([
      tx.membership.count({ where: { tenantId, status: 'ACTIVE', role: { key: { not: 'client' } } } }),
      tx.project.count({ where: { tenantId, deletedAt: null, status: { not: 'CANCELLED' } } }),
      tx.integrationConnection.count({ where: { tenantId, status: { not: 'DISCONNECTED' } } }),
      tx.webhookEndpoint.count({ where: { tenantId, isActive: true } }),
      storageUsedBytes(tx, tenantId),
    ]);
    return { employees, projects, integrations: connections + endpoints, storageGb: Math.round((storageBytes / GB) * 100) / 100, storageBytes };
  }

  static violations(usage: TenantUsage, limits: PlanLimits): PlanLimitViolation[] {
    return (Object.keys(RESOURCE_LABELS) as (keyof PlanLimits)[])
      .filter((k) => limits[k] !== null && usage[k] > (limits[k] as number))
      .map((k) => ({ resource: k, used: usage[k], limit: limits[k] as number }));
  }

  /** The company's file storage: used and left, by area and by person (shared by everyone, not per person). */
  storage(): Promise<StorageUsageDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const [limit, { byArea, byUploader }] = await Promise.all([storageLimit(tx, tenantId), storageBreakdown(tx, tenantId)]);
      const used = byArea.reduce((n, a) => n + a.bytes, 0);
      const top = byUploader.slice(0, 10);
      const ids = top.map((u) => u.membershipId).filter((id): id is string => !!id);
      const members = new Map((await tx.membership.findMany({ where: { tenantId, id: { in: ids } }, include: memberInclude })).map((m) => [m.id, toMemberRef(m)]));
      return {
        used,
        limit: limit.bytes,
        left: Math.max(0, limit.bytes - used),
        limitSource: limit.source,
        planLimit: limit.planBytes,
        byArea,
        byPerson: top.map((u) => ({ member: (u.membershipId && members.get(u.membershipId)) || null, bytes: u.bytes, files: u.files })),
      };
    });
  }

  get(): Promise<SubscriptionDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const sub = assertFound(await tx.subscription.findUnique({ where: { tenantId: auth.tenantId! }, include: { plan: true } }), 'Subscription');
      const usage = await SubscriptionService.usage(tx, auth.tenantId!);
      const limits = planLimits(sub.plan);
      const storageLimit = await storageLimitBytes(tx, auth.tenantId!);
      const trialDaysLeft =
        sub.status === 'TRIALING' && sub.trialEndsAt ? Math.max(0, Math.ceil((sub.trialEndsAt.getTime() - Date.now()) / DAY_MS)) : null;
      return {
        plan: toPlanDto(sub.plan),
        status: sub.status,
        billingCycle: sub.billingCycle,
        trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
        trialDaysLeft,
        currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
        currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
        usage: {
          employees: { used: usage.employees, limit: limits.employees },
          projects: { used: usage.projects, limit: limits.projects },
          integrations: { used: usage.integrations, limit: limits.integrations },
          storage: {
            used: usage.storageBytes,
            limit: storageLimit,
            note:
              'Documents, images in ideas, and files on tickets, expenses and assets' +
              (limits.storageGb === null || storageLimit < limits.storageGb * 1024 ** 3 ? `. This server allows ${formatBytes(storageLimit)} per company.` : ''),
          },
        },
      };
    });
  }

  async changePlan(input: Required<ChangePlanInput>): Promise<SubscriptionDto> {
    const auth = requireAuth();
    const plan = await this.db.prisma.plan.findUnique({ where: { key: input.planKey } });
    if (!plan || (!plan.isPublic && plan.key !== 'free')) throw notFound('Plan');

    const recordAttempt = (outcome: string, extra: Record<string, unknown> = {}) =>
      this.db.tenant((tx) =>
        this.audit.record(tx, {
          action: 'subscription.change_requested',
          entityType: 'subscription',
          summary: `Requested plan change to ${plan.name} (${input.billingCycle.toLowerCase()}) — ${outcome}`,
          changes: { planKey: plan.key, billingCycle: input.billingCycle, outcome, ...extra } as never,
        }),
      );

    if (!isFreePlan(plan)) {
      await recordAttempt('payment_required');
      throw new HttpException({ message: PAYMENT_COMING_SOON, code: 'PAYMENT_REQUIRED', details: { planKey: plan.key } }, HttpStatus.PAYMENT_REQUIRED);
    }

    const result = await this.db.tenant(async (tx) => {
      const sub = assertFound(await tx.subscription.findUnique({ where: { tenantId: auth.tenantId! }, include: { plan: true } }), 'Subscription');
      const violations = SubscriptionService.violations(await SubscriptionService.usage(tx, auth.tenantId!), planLimits(plan));
      if (violations.length) return { violations };
      const now = new Date();
      await tx.subscription.update({
        where: { id: sub.id },
        data: { planId: plan.id, status: 'ACTIVE', billingCycle: input.billingCycle, trialEndsAt: null, currentPeriodStart: now, currentPeriodEnd: null, cancelAtPeriodEnd: false },
      });
      const tenant = await tx.tenant.findUnique({ where: { id: auth.tenantId! } });
      if (tenant && (tenant.status === 'TRIAL' || tenant.status === 'PAST_DUE')) {
        await tx.tenant.update({ where: { id: tenant.id }, data: { status: 'ACTIVE' } });
      }
      await this.audit.record(tx, {
        action: 'subscription.plan_changed',
        entityType: 'subscription',
        entityId: sub.id,
        summary: `Switched plan from ${sub.plan.name} to ${plan.name}`,
        changes: { plan: { from: sub.plan.key, to: plan.key }, status: { from: sub.status, to: 'ACTIVE' } },
      });
      return { violations: [] };
    });

    if (result.violations.length) {
      await recordAttempt('over_limits', { violations: result.violations });
      const list = result.violations.map((v) => `${RESOURCE_LABELS[v.resource]}: using ${v.used}, ${plan.name} allows ${v.limit}`).join('; ');
      throw new HttpException(
        { message: `Your current usage exceeds the ${plan.name} plan limits. Reduce ${list}.`, code: 'PLAN_LIMIT', details: { violations: result.violations } },
        HttpStatus.CONFLICT,
      );
    }
    return this.get();
  }
}

