import type { Prisma } from '@prisma/client';
import type { PlanKey } from '@splec/shared';
import type { Db } from '../core/db/db.service';

/** Plan for the companies the platform admin owns. Demo companies keep their current plan. */
const OPERATOR_PLAN_KEY: PlanKey = 'enterprise';

/**
 * Replaces the trial of the platform admin's own companies and of demo companies with an
 * open-ended plan (ACTIVE, no trial or period end), so they never reach "Your trial has ended".
 * Only TRIALING/EXPIRED subscriptions are touched — a plan the platform admin chose by hand is
 * kept — so running the seed again changes nothing. Returns the names of the companies changed.
 */
export async function ensureComplimentaryPlans(db: Db, operatorUserId: string): Promise<string[]> {
  return db.system('seed: open-ended plans for the operator and demo companies', async (tx) => {
    const tenants = await tx.tenant.findMany({
      where: {
        deletedAt: null,
        subscription: { is: { status: { in: ['TRIALING', 'EXPIRED'] } } },
        OR: [{ isDemo: true }, { memberships: { some: { userId: operatorUserId, isOwner: true } } }],
      },
      include: { subscription: { include: { plan: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (!tenants.length) return [];

    const operatorPlan = await tx.plan.findUnique({ where: { key: OPERATOR_PLAN_KEY } });
    const now = new Date();
    const updated: string[] = [];
    for (const tenant of tenants) {
      const sub = tenant.subscription!;
      const plan = tenant.isDemo || !operatorPlan ? sub.plan : operatorPlan;
      const changes: Record<string, { from: unknown; to: unknown }> = { subscriptionStatus: { from: sub.status, to: 'ACTIVE' } };
      if (plan.id !== sub.planId) changes.plan = { from: sub.plan.key, to: plan.key };
      if (sub.trialEndsAt) changes.trialEndsAt = { from: sub.trialEndsAt.toISOString(), to: null };
      if (sub.currentPeriodEnd) changes.currentPeriodEnd = { from: sub.currentPeriodEnd.toISOString(), to: null };

      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          planId: plan.id,
          status: 'ACTIVE',
          trialEndsAt: null,
          currentPeriodStart: now,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          provider: 'manual',
        },
      });
      if (tenant.status === 'TRIAL' || tenant.status === 'PAST_DUE') {
        await tx.tenant.update({ where: { id: tenant.id }, data: { status: 'ACTIVE' } });
        changes.status = { from: tenant.status, to: 'ACTIVE' };
      }
      await tx.platformAuditLog.create({
        data: {
          action: 'tenant.updated',
          targetType: 'tenant',
          targetId: tenant.id,
          data: { tenantName: tenant.name, reason: 'Complimentary plan (seed)', changes } as Prisma.InputJsonObject,
        },
      });
      updated.push(tenant.name);
    }
    return updated;
  });
}
