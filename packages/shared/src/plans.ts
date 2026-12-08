/**
 * SaaS plans for Elqyra Business Suite itself (platform billing — separate from each
 * company's own invoicing). Prices are list prices in INR and are configurable by the
 * Platform Super Admin; `null` limits mean unlimited.
 */
export const PLAN_KEYS = ['free', 'starter', 'professional', 'business', 'enterprise'] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

export interface PlanLimits {
  employees: number | null;
  projects: number | null;
  storageGb: number | null;
  integrations: number | null;
}

export interface PlanDefinition {
  key: PlanKey;
  name: string;
  description: string;
  priceMonthly: number | null;
  priceYearly: number | null;
  currency: 'INR';
  limits: PlanLimits;
  highlights: string[];
}

export const TRIAL_DAYS = 14;
export const TRIAL_PLAN_KEY: PlanKey = 'professional';

export const PLAN_DEFINITIONS: PlanDefinition[] = [
  {
    key: 'free',
    name: 'Free',
    description: 'For freelancers and tiny teams getting organised.',
    priceMonthly: 0,
    priceYearly: 0,
    currency: 'INR',
    limits: { employees: 3, projects: 3, storageGb: 1, integrations: 1 },
    highlights: ['3 team members', '3 active projects', 'CRM & tasks', 'Data export always included'],
  },
  {
    key: 'starter',
    name: 'Starter',
    description: 'For small service businesses.',
    priceMonthly: 999,
    priceYearly: 9990,
    currency: 'INR',
    limits: { employees: 10, projects: 25, storageGb: 10, integrations: 3 },
    highlights: ['10 team members', '25 projects', 'Invoices & expenses', '3 integrations'],
  },
  {
    key: 'professional',
    name: 'Professional',
    description: 'For growing agencies and software teams.',
    priceMonthly: 2999,
    priceYearly: 29990,
    currency: 'INR',
    limits: { employees: 50, projects: null, storageGb: 50, integrations: 10 },
    highlights: ['50 team members', 'Unlimited projects', 'Agile boards & sprints', '10 integrations'],
  },
  {
    key: 'business',
    name: 'Business',
    description: 'For established companies with multiple teams.',
    priceMonthly: 7999,
    priceYearly: 79990,
    currency: 'INR',
    limits: { employees: 200, projects: null, storageGb: 200, integrations: null },
    highlights: ['200 team members', 'Unlimited integrations', 'Advanced reports', 'Priority support'],
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    description: 'Custom limits, SSO and dedicated support.',
    priceMonthly: null,
    priceYearly: null,
    currency: 'INR',
    limits: { employees: null, projects: null, storageGb: null, integrations: null },
    highlights: ['Unlimited everything', 'SSO & audit exports', 'Dedicated success manager', 'Custom SLA'],
  },
];
