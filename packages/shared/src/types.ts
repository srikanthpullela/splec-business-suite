import type { PermissionKey } from './permissions';
import type { MembershipStatus, SubscriptionStatus, TenantStatus } from './enums';
import type { PlanKey } from './plans';

/** Standard paginated list response returned by every list endpoint. */
export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Standard error body returned by the API's global exception filter. */
export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string;
  code?: string;
  details?: unknown;
  requestId?: string;
}

export interface SessionUser {
  id: string;
  email: string;
  secondaryEmail: string | null;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  isPlatformAdmin: boolean;
}

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  /** Demo company with sample data (clearly labelled in the UI). */
  isDemo: boolean;
  logoUrl: string | null;
  currency: string;
  timezone: string;
}

export interface MembershipSummary {
  membershipId: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  roleKey: string;
  roleName: string;
  status: MembershipStatus;
}

export interface SubscriptionSummary {
  planKey: PlanKey;
  planName: string;
  status: SubscriptionStatus;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
}

/** Returned by `GET /api/v1/auth/me` — everything the web app needs to bootstrap. */
export interface AuthSession {
  user: SessionUser;
  tenant: TenantSummary | null;
  membership: {
    id: string;
    roleId: string;
    roleKey: string;
    roleName: string;
    isOwner: boolean;
  } | null;
  permissions: PermissionKey[];
  memberships: MembershipSummary[];
  subscription: SubscriptionSummary | null;
}

export type LoginResponse =
  | { mfaRequired: false; accessToken: string; expiresIn: number }
  | { mfaRequired: true; mfaToken: string };

export interface TokenResponse {
  accessToken: string;
  expiresIn: number;
}

/** Minimal person reference embedded in other resources (assignee, manager, …). */
export interface MemberRef {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}
