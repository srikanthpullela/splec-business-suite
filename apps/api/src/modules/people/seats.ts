import { ForbiddenException } from '@nestjs/common';
import { PLAN_DEFINITIONS, type PlanLimits } from '@splec/shared';
import type { Tx } from '../../core/db/db.service';

/**
 * Seats used = active staff memberships + pending (unexpired) staff invitations.
 * Client-portal users (system role `client`) never consume seats.
 * Throws 403 PLAN_LIMIT when adding `adding` more seats would exceed the plan's employee limit.
 */
export async function assertSeatsAvailable(tx: Tx, tenantId: string, adding = 1) {
  const sub = await tx.subscription.findUnique({ where: { tenantId }, include: { plan: true } });
  const limits = (sub?.plan.limits as PlanLimits | null | undefined) ?? PLAN_DEFINITIONS.find((p) => p.key === 'free')!.limits;
  const max = limits.employees;
  if (max === null || max === undefined) return;
  const [active, pending] = await Promise.all([
    tx.membership.count({ where: { tenantId, status: 'ACTIVE', role: { key: { not: 'client' } } } }),
    tx.invitation.count({ where: { tenantId, status: 'PENDING', expiresAt: { gt: new Date() }, role: { key: { not: 'client' } } } }),
  ]);
  if (active + pending + adding > max) {
    const planName = sub?.plan.name ?? 'Free';
    throw new ForbiddenException({
      message: `Your ${planName} plan allows ${max} team member${max === 1 ? '' : 's'} (including pending invitations). You have ${active} active and ${pending} pending. Upgrade your plan or revoke pending invitations to add more people.`,
      code: 'PLAN_LIMIT',
      details: { limit: max, active, pending },
    });
  }
}
