/**
 * Domain enums shared by API (mirrors Prisma enums in apps/api/prisma/schema.prisma) and web.
 * Keep values identical to the Prisma schema.
 */
const e = <T extends readonly string[]>(values: T) => values;

export const BUSINESS_TYPES = e([
  'SOFTWARE_DEVELOPMENT',
  'IT_CONSULTING',
  'IT_SERVICES',
  'MARKETING_AGENCY',
  'DESIGN_STUDIO',
  'CONSULTING',
  'PROFESSIONAL_SERVICES',
  'OTHER',
] as const);
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const TENANT_STATUSES = e(['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED'] as const);
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const MEMBERSHIP_STATUSES = e(['ACTIVE', 'SUSPENDED', 'REMOVED'] as const);
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const INVITATION_STATUSES = e(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'] as const);
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const EMPLOYMENT_TYPES = e(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'] as const);
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYMENT_STATUSES = e(['ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD', 'EXITED'] as const);
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

export const CLIENT_TYPES = e(['COMPANY', 'INDIVIDUAL'] as const);
export type ClientType = (typeof CLIENT_TYPES)[number];

export const CLIENT_STATUSES = e(['ACTIVE', 'INACTIVE'] as const);
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const LEAD_SOURCES = e([
  'WEBSITE',
  'MANUAL',
  'REFERRAL',
  'API',
  'IMPORT',
  'SOCIAL_MEDIA',
  'EVENT',
  'PARTNER',
  'OTHER',
] as const);
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const PIPELINE_STAGE_TYPES = e(['OPEN', 'WON', 'LOST'] as const);
export type PipelineStageType = (typeof PIPELINE_STAGE_TYPES)[number];

/** Default pipeline seeded for each company (configurable per company). */
export const DEFAULT_PIPELINE_STAGES: { name: string; type: PipelineStageType; color: string }[] = [
  { name: 'New Lead', type: 'OPEN', color: '#64748b' },
  { name: 'Contacted', type: 'OPEN', color: '#0ea5e9' },
  { name: 'Qualified', type: 'OPEN', color: '#6366f1' },
  { name: 'Discussion', type: 'OPEN', color: '#8b5cf6' },
  { name: 'Proposal Sent', type: 'OPEN', color: '#f59e0b' },
  { name: 'Negotiation', type: 'OPEN', color: '#f97316' },
  { name: 'Won', type: 'WON', color: '#10b981' },
  { name: 'Lost', type: 'LOST', color: '#ef4444' },
];

export const CRM_ACTIVITY_TYPES = e(['NOTE', 'CALL', 'EMAIL', 'MEETING', 'STAGE_CHANGE', 'FOLLOW_UP'] as const);
export type CrmActivityType = (typeof CRM_ACTIVITY_TYPES)[number];

export const PROJECT_STATUSES = e([
  'PLANNING',
  'NOT_STARTED',
  'IN_PROGRESS',
  'ON_HOLD',
  'AT_RISK',
  'DELAYED',
  'COMPLETED',
  'CANCELLED',
] as const);
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const ACTIVE_PROJECT_STATUSES: ProjectStatus[] = ['PLANNING', 'NOT_STARTED', 'IN_PROGRESS', 'AT_RISK', 'DELAYED'];

export const PRIORITIES = e(['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const);
export type Priority = (typeof PRIORITIES)[number];

export const BILLING_TYPES = e(['FIXED_PRICE', 'TIME_AND_MATERIALS', 'MILESTONE', 'RETAINER', 'NON_BILLABLE'] as const);
export type BillingType = (typeof BILLING_TYPES)[number];

export const PROJECT_MEMBER_ROLES = e(['MANAGER', 'LEAD', 'MEMBER', 'VIEWER'] as const);
export type ProjectMemberRole = (typeof PROJECT_MEMBER_ROLES)[number];

export const MILESTONE_STATUSES = e(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'MISSED'] as const);
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

export const TASK_TYPES = e(['TASK', 'BUG', 'STORY', 'EPIC', 'FEATURE', 'IMPROVEMENT', 'SUPPORT'] as const);
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_STATUSES = e(['BACKLOG', 'TODO', 'IN_PROGRESS', 'CODE_REVIEW', 'TESTING', 'BLOCKED', 'DONE'] as const);
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const OPEN_TASK_STATUSES: TaskStatus[] = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'CODE_REVIEW', 'TESTING', 'BLOCKED'];

export const TASK_PRIORITIES = e(['LOWEST', 'LOW', 'MEDIUM', 'HIGH', 'HIGHEST'] as const);
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const BUG_SEVERITIES = e(['BLOCKER', 'CRITICAL', 'MAJOR', 'MINOR', 'TRIVIAL'] as const);
export type BugSeverity = (typeof BUG_SEVERITIES)[number];

export const SPRINT_STATUSES = e(['PLANNED', 'ACTIVE', 'COMPLETED'] as const);
export type SprintStatus = (typeof SPRINT_STATUSES)[number];

export const INVOICE_STATUSES = e(['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'] as const);
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** INTRA_STATE → CGST + SGST, INTER_STATE → IGST, EXPORT / NO_TAX → zero GST. */
export const TAX_MODES = e(['INTRA_STATE', 'INTER_STATE', 'EXPORT', 'NO_TAX'] as const);
export type TaxMode = (typeof TAX_MODES)[number];

export const PAYMENT_METHODS = e([
  'UPI',
  'CARD',
  'NET_BANKING',
  'BANK_TRANSFER',
  'CASH',
  'CHEQUE',
  'WALLET',
  'OTHER',
] as const);
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = e(['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'] as const);
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_GATEWAYS = e(['MANUAL', 'RAZORPAY', 'CASHFREE', 'STRIPE'] as const);
export type PaymentGateway = (typeof PAYMENT_GATEWAYS)[number];

export const EXPENSE_CATEGORIES = e([
  'SALARIES',
  'SOFTWARE_SUBSCRIPTIONS',
  'CLOUD_INFRASTRUCTURE',
  'OFFICE_OPERATIONS',
  'VENDOR_PAYMENTS',
  'TRAVEL',
  'MARKETING',
  'TAXES_FEES',
  'EQUIPMENT',
  'OTHER',
] as const);
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_STATUSES = e(['SUBMITTED', 'APPROVED', 'REJECTED', 'PAID'] as const);
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const ASSET_CATEGORIES = e([
  'LAPTOP',
  'DESKTOP',
  'MONITOR',
  'PHONE',
  'TABLET',
  'ACCESSORY',
  'NETWORKING',
  'FURNITURE',
  'SOFTWARE_LICENSE',
  'VEHICLE',
  'OTHER',
] as const);
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export const ASSET_STATUSES = e(['IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'RETIRED', 'LOST'] as const);
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = e(['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED'] as const);
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const BILLING_CYCLES = e(['MONTHLY', 'YEARLY'] as const);
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const INTEGRATION_STATUSES = e(['CONNECTED', 'ERROR', 'DISCONNECTED'] as const);
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

/** Human readable label: `IN_PROGRESS` → `In progress`. */
export function enumLabel(value: string | null | undefined): string {
  if (!value) return '';
  const s = value.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Indian GST state codes (first two digits of a GSTIN). */
export const INDIAN_STATES: { code: string; name: string }[] = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
];
