import { z } from 'zod';
import { DOMAIN_EVENTS } from '../events';
import { BILLING_CYCLES, SUBSCRIPTION_STATUSES, TENANT_STATUSES, type BillingCycle, type IntegrationStatus, type SubscriptionStatus } from '../enums';
import type { IntegrationProvider } from '../integrations';
import { PLAN_KEYS, type PlanKey, type PlanLimits } from '../plans';
import type { MemberRef } from '../types';
import { listQuerySchema } from './common';

// Zod schemas + DTOs for the platform module (integrations, webhooks, subscription, super admin).

/** Synthetic event type used by the "Send test" button. */
export const WEBHOOK_PING_EVENT = 'webhook.ping';
export const WEBHOOK_ALL_EVENTS = '*';
export const WEBHOOK_SECRET_PREFIX = 'whsec_';
export const WEBHOOK_SIGNATURE_HEADER = 'X-Elqyra-Signature';

// ───────────────────────────── Webhooks ─────────────────────────────

const webhookUrl = z
  .string()
  .trim()
  .min(1, 'URL is required')
  .max(2048, 'URL is too long (max 2048 characters)')
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname && !u.username && !u.password;
    } catch {
      return false;
    }
  }, 'Enter a valid http(s) URL without credentials');

const webhookEvents = z
  .array(z.enum([...DOMAIN_EVENTS, WEBHOOK_ALL_EVENTS] as [string, ...string[]]))
  .min(1, 'Select at least one event')
  .max(DOMAIN_EVENTS.length + 1)
  .transform((events) => (events.includes(WEBHOOK_ALL_EVENTS) ? [WEBHOOK_ALL_EVENTS] : [...new Set(events)]));

export const createWebhookSchema = z.object({
  url: webhookUrl,
  description: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  events: webhookEvents,
});
export type CreateWebhookInput = z.input<typeof createWebhookSchema>;
export type CreateWebhookData = z.output<typeof createWebhookSchema>;

export const updateWebhookSchema = z.object({
  url: webhookUrl.optional(),
  description: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => (v === undefined ? undefined : v ? v : null)),
  events: webhookEvents.optional(),
  isActive: z.boolean().optional(),
});
export type UpdateWebhookInput = z.input<typeof updateWebhookSchema>;
export type UpdateWebhookData = z.output<typeof updateWebhookSchema>;

export const webhookDeliveryQuerySchema = listQuerySchema.pick({ page: true, pageSize: true });
export type WebhookDeliveryQuery = z.output<typeof webhookDeliveryQuerySchema>;

export type WebhookDeliveryStatusValue = 'PENDING' | 'SUCCEEDED' | 'FAILED';

export interface WebhookEndpointDto {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  lastDelivery: { status: WebhookDeliveryStatusValue; responseCode: number | null; at: string } | null;
}

/** Returned only by create and rotate-secret — the secret is never shown again. */
export interface WebhookEndpointWithSecretDto extends WebhookEndpointDto {
  secret: string;
}

export interface WebhookDeliveryDto {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  status: WebhookDeliveryStatusValue;
  attempts: number;
  responseCode: number | null;
  durationMs: number | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookTestResultDto {
  status: WebhookDeliveryStatusValue;
  responseCode: number | null;
  durationMs: number;
  error: string | null;
}

// ─────────────────────────── Integrations ───────────────────────────

export interface IntegrationCatalogItemDto extends IntegrationProvider {
  connected: boolean;
  connectionCount: number;
  lastError: string | null;
}

export interface IntegrationConnectionDto {
  id: string;
  provider: string;
  providerName: string;
  status: IntegrationStatus;
  displayName: string | null;
  scopes: string[];
  externalAccountId: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  connectedBy: { userId: string; name: string; email: string } | null;
  connectedAt: string;
  /** True for summary rows synthesised from other data (e.g. webhooks) — managed elsewhere. */
  synthetic: boolean;
  manageUrl: string | null;
  summary: string | null;
}

export const connectIntegrationSchema = z.object({}).catchall(z.unknown());
export type ConnectIntegrationInput = z.infer<typeof connectIntegrationSchema>;

export interface ConnectIntegrationResultDto {
  provider: string;
  /** `configure` = continue in the provider's own settings page (e.g. webhooks). */
  next: 'configure' | 'connected' | 'redirect';
  url: string | null;
  connection: IntegrationConnectionDto | null;
  message: string;
}

// ─────────────────────────── Subscription ───────────────────────────

const limitValue = z.union([z.number().int().min(0).max(1_000_000), z.null()]);
export const planLimitsSchema = z.object({
  employees: limitValue,
  projects: limitValue,
  storageGb: limitValue,
  integrations: limitValue,
});

export const changePlanSchema = z.object({
  planKey: z.enum(PLAN_KEYS),
  billingCycle: z.enum(BILLING_CYCLES).default('MONTHLY'),
});
export type ChangePlanInput = z.input<typeof changePlanSchema>;

export interface PlanDto {
  id: string;
  key: PlanKey | string;
  name: string;
  description: string | null;
  priceMonthly: string | null;
  priceYearly: string | null;
  currency: string;
  limits: PlanLimits;
  highlights: string[];
  isPublic: boolean;
  sortOrder: number;
}

export interface UsageMeter {
  used: number;
  limit: number | null;
  note?: string;
}

export interface SubscriptionDto {
  plan: PlanDto;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  trialEndsAt: string | null;
  trialDaysLeft: number | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  usage: {
    employees: UsageMeter;
    projects: UsageMeter;
    integrations: UsageMeter;
    /** Bytes of uploaded files (documents, idea images, attachments) against the company's file storage limit. */
    storage: UsageMeter;
  };
}

/** Where a company's stored files are. `unsaved`: uploads for a ticket, expense or asset never saved (removed after a day). */
export const STORAGE_AREAS = ['documents', 'ideas', 'tickets', 'expenses', 'assets', 'unsaved'] as const;
export type StorageArea = (typeof STORAGE_AREAS)[number];

/** The company's file storage: one allowance shared by everyone in the company, not per person. */
export interface StorageUsageDto {
  used: number;
  limit: number;
  /** Bytes still free (0 when full). */
  left: number;
  /** `server` when this server allows less than the plan includes (FILE_STORAGE_LIMIT_MB); `plan` otherwise. */
  limitSource: 'server' | 'plan';
  /** What the plan includes, in bytes; null = unlimited. */
  planLimit: number | null;
  /** Every area, largest first. */
  byArea: { area: StorageArea; bytes: number; files: number }[];
  /** Who uploaded the files, largest first (top 10); `member` is null for people no longer in the company. */
  byPerson: { member: MemberRef | null; bytes: number; files: number }[];
}

export interface PlanLimitViolation {
  resource: keyof PlanLimits;
  used: number;
  limit: number;
}

// ─────────────────────────── Platform admin ───────────────────────────

export const platformTenantQuerySchema = listQuerySchema.extend({
  status: z.enum(TENANT_STATUSES).optional(),
  planKey: z.string().trim().max(50).optional(),
});
export type PlatformTenantQuery = z.input<typeof platformTenantQuerySchema>;

export const updatePlatformTenantSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'CANCELLED']).optional(),
    planKey: z.string().trim().min(1).max(50).optional(),
    subscriptionStatus: z.enum(SUBSCRIPTION_STATUSES).optional(),
    extendTrialDays: z.number().int().min(1).max(365).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export type UpdatePlatformTenantInput = z.input<typeof updatePlatformTenantSchema>;

const price = z.union([z.coerce.number().finite().min(0).max(99_999_999), z.null()]);
export const updatePlanSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    description: z
      .string()
      .trim()
      .max(300)
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : v ? v : null)),
    priceMonthly: price.optional(),
    priceYearly: price.optional(),
    limits: planLimitsSchema.optional(),
    highlights: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
    isPublic: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export type UpdatePlanInput = z.input<typeof updatePlanSchema>;

export const platformAuditQuerySchema = listQuerySchema.pick({ page: true, pageSize: true, q: true });

export interface PlatformOverviewDto {
  tenants: { total: number; byStatus: Record<string, number> };
  newTenantsByMonth: { month: string; count: number }[];
  subscriptions: {
    byPlan: { planKey: string; planName: string; count: number }[];
    byStatus: Record<string, number>;
  };
  mrrEstimate: { amount: string; currency: string; label: string };
  trialsExpiringIn7Days: number;
  churned: number;
  totalUsers: number;
  /** The whole database (every company's records and files), against DATABASE_STORAGE_LIMIT_MB. */
  database: { used: number; limit: number | null; files: number };
}

export interface PlatformTenantDto {
  id: string;
  name: string;
  slug: string;
  status: (typeof TENANT_STATUSES)[number];
  isDemo: boolean;
  createdAt: string;
  plan: { key: string; name: string } | null;
  subscriptionStatus: SubscriptionStatus | null;
  billingCycle: BillingCycle | null;
  trialEndsAt: string | null;
  memberCount: number;
  projectCount: number;
  ownerEmail: string | null;
}

export interface PlatformAuditLogDto {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  data: unknown;
  ip: string | null;
  actor: { userId: string; email: string } | null;
  createdAt: string;
}
