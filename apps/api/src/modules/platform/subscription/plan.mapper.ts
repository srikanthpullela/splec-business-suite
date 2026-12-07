import type { Plan } from '@prisma/client';
import { PLAN_DEFINITIONS, type PlanDto, type PlanLimits } from '@splec/shared';
import { money } from '../../../common/serialize';

const EMPTY_LIMITS: PlanLimits = { employees: null, projects: null, storageGb: null, integrations: null };

export function planLimits(plan: Plan): PlanLimits {
  const raw = (plan.limits ?? {}) as Partial<Record<keyof PlanLimits, unknown>>;
  const fallback = PLAN_DEFINITIONS.find((p) => p.key === plan.key)?.limits ?? EMPTY_LIMITS;
  const pick = (k: keyof PlanLimits) => (k in raw ? (typeof raw[k] === 'number' ? (raw[k] as number) : null) : fallback[k]);
  return { employees: pick('employees'), projects: pick('projects'), storageGb: pick('storageGb'), integrations: pick('integrations') };
}

export function toPlanDto(plan: Plan): PlanDto {
  return {
    id: plan.id,
    key: plan.key,
    name: plan.name,
    description: plan.description,
    priceMonthly: money(plan.priceMonthly),
    priceYearly: money(plan.priceYearly),
    currency: plan.currency,
    limits: planLimits(plan),
    highlights: plan.highlights,
    isPublic: plan.isPublic,
    sortOrder: plan.sortOrder,
  };
}

/** A plan is free when both list prices are zero. `null` (custom pricing) is NOT free. */
export function isFreePlan(plan: Plan): boolean {
  return plan.priceMonthly !== null && plan.priceMonthly.isZero() && (plan.priceYearly === null || plan.priceYearly.isZero());
}
