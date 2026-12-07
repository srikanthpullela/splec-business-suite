import { z } from 'zod';
import type {
  ClientStatus,
  InvitationStatus,
  InvoiceStatus,
  MembershipStatus,
  MilestoneStatus,
  PaymentMethod,
  PaymentStatus,
  ProjectStatus,
  TaskPriority,
  TaskStatus,
  TaskType,
  TaxMode,
} from '../enums';
import { emailSchema } from './auth';
import { listQuerySchema, optionalText } from './common';
import type { InvoiceItemDto, PartySnapshot } from './finance';

// Client portal (Phase 5): what external customers can see and do, plus the staff-side controls.
// Every client-facing DTO is an allow-list — internal fields (estimates, emails, internal comments,
// health flags, rates, notes) are never part of these shapes.

// ───────────────────────────── Client-facing statuses ─────────────────────────────

/** Project status as shown to clients. Internal health flags (at risk, delayed) read as "In progress". */
export const PORTAL_PROJECT_STATUSES = ['PLANNING', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED'] as const;
export type PortalProjectStatus = (typeof PORTAL_PROJECT_STATUSES)[number];

export function toPortalProjectStatus(status: ProjectStatus): PortalProjectStatus {
  switch (status) {
    case 'PLANNING':
    case 'NOT_STARTED':
      return 'PLANNING';
    case 'ON_HOLD':
    case 'COMPLETED':
    case 'CANCELLED':
      return status;
    default:
      return 'IN_PROGRESS';
  }
}

/** Task status as shown to clients — the internal workflow (backlog, code review, blocked…) is simplified. */
export const PORTAL_TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'] as const;
export type PortalTaskStatus = (typeof PORTAL_TASK_STATUSES)[number];

export function toPortalTaskStatus(status: TaskStatus): PortalTaskStatus {
  switch (status) {
    case 'BACKLOG':
    case 'TODO':
      return 'TODO';
    case 'CODE_REVIEW':
    case 'TESTING':
      return 'IN_REVIEW';
    case 'DONE':
      return 'DONE';
    default:
      return 'IN_PROGRESS';
  }
}

export const PORTAL_STATUS_LABELS: Record<PortalProjectStatus | PortalTaskStatus, string> = {
  PLANNING: 'Planning',
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  TODO: 'To do',
  IN_REVIEW: 'In review',
  DONE: 'Done',
};

/** Priorities a client can pick for a support request (HIGHEST is presented as "Urgent"). */
export const PORTAL_REQUEST_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'HIGHEST'] as const satisfies readonly TaskPriority[];
export type PortalRequestPriority = (typeof PORTAL_REQUEST_PRIORITIES)[number];

export const PORTAL_PRIORITY_LABELS: Record<TaskPriority, string> = {
  LOWEST: 'Low',
  LOW: 'Low',
  MEDIUM: 'Normal',
  HIGH: 'High',
  HIGHEST: 'Urgent',
};

// ───────────────────────────── Schemas (staff) ─────────────────────────────

export const invitePortalUserSchema = z.object({
  email: emailSchema,
  /** Used to greet the person in the invitation email. */
  name: optionalText(120),
});
export type InvitePortalUserInput = z.input<typeof invitePortalUserSchema>;
export type InvitePortalUser = z.output<typeof invitePortalUserSchema>;

export const portalAdminClientsQuerySchema = z.object({ q: z.string().trim().max(120).optional() });
export type PortalAdminClientsQuery = z.output<typeof portalAdminClientsQuerySchema>;

export const portalAdminProjectsQuerySchema = z.object({ clientId: z.uuid().optional() });
export type PortalAdminProjectsQuery = z.output<typeof portalAdminProjectsQuerySchema>;

export const updatePortalProjectSchema = z.object({ clientPortalVisible: z.boolean() });
export type UpdatePortalProjectInput = z.output<typeof updatePortalProjectSchema>;

export const updatePortalTaskSchema = z.object({ clientVisible: z.boolean() });
export type UpdatePortalTaskInput = z.output<typeof updatePortalTaskSchema>;

// ───────────────────────────── Schemas (client) ─────────────────────────────

export const portalCommentSchema = z.object({
  body: z.string().trim().min(1, 'Write a message first').max(5000, 'Keep messages under 5,000 characters'),
});
export type PortalCommentInput = z.output<typeof portalCommentSchema>;

export const createSupportRequestSchema = z.object({
  projectId: z.uuid('Choose a project'),
  title: z.string().trim().min(3, 'Add a short summary (at least 3 characters)').max(200, 'Keep the summary under 200 characters'),
  description: z.string().trim().min(10, 'Describe what you need (at least 10 characters)').max(5000, 'Keep the description under 5,000 characters'),
  priority: z.enum(PORTAL_REQUEST_PRIORITIES).default('MEDIUM'),
});
export type CreateSupportRequestInput = z.input<typeof createSupportRequestSchema>;
export type CreateSupportRequest = z.output<typeof createSupportRequestSchema>;

export const portalInvoiceListQuerySchema = listQuerySchema.extend({
  /** open = issued/partially paid/overdue with a balance; paid = fully paid. */
  status: z.enum(['open', 'paid', 'all']).default('all'),
});
export type PortalInvoiceListQuery = z.output<typeof portalInvoiceListQuerySchema>;

export const portalSupportListQuerySchema = listQuerySchema.extend({
  status: z.enum(['open', 'closed', 'all']).default('all'),
  projectId: z.uuid().optional(),
});
export type PortalSupportListQuery = z.output<typeof portalSupportListQuerySchema>;

export const portalPageQuerySchema = listQuerySchema;
export type PortalPageQuery = z.output<typeof portalPageQuerySchema>;

export const portalActivityQuerySchema = z.object({
  projectId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});
export type PortalActivityQuery = z.output<typeof portalActivityQuerySchema>;

export const PORTAL_QUOTE_DECISIONS = ['ACCEPT', 'REJECT'] as const;
export type PortalQuoteDecision = (typeof PORTAL_QUOTE_DECISIONS)[number];

export const portalQuoteResponseSchema = z.object({
  decision: z.enum(PORTAL_QUOTE_DECISIONS),
  /** Typed full name used as the acceptance signature (defaults to the signed-in user's name). */
  name: z.string().trim().min(2, 'Type your full name').max(120).optional(),
  reason: optionalText(1000),
});
export type PortalQuoteResponseInput = z.input<typeof portalQuoteResponseSchema>;
export type PortalQuoteResponse = z.output<typeof portalQuoteResponseSchema>;

// ───────────────────────────── DTOs (client) ─────────────────────────────

export interface PortalCompanyDto {
  name: string;
  logoUrl: string | null;
  /** Hex colour (#rgb / #rrggbb) or null for the default theme. */
  brandColor: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
}

export interface PortalMeDto {
  client: { id: string; name: string };
  company: PortalCompanyDto;
  user: { name: string; firstName: string; email: string };
  /** The client's billing currency. */
  currency: string;
  counts: { activeProjects: number; unpaidInvoices: number; pendingQuotes: number; openRequests: number };
  /** Outstanding balance across unpaid invoices, per currency. */
  outstanding: { currency: string; amount: string }[];
  features: { quotes: boolean; onlinePayments: boolean };
}

export interface PortalMilestoneRef {
  id: string;
  name: string;
  dueDate: string | null;
  status: MilestoneStatus;
}

export interface PortalProjectDto {
  id: string;
  code: string;
  name: string;
  status: PortalProjectStatus;
  /** Done tasks / total tasks (100 when the project is completed). */
  progress: number;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  nextMilestone: PortalMilestoneRef | null;
  milestoneCounts: { total: number; completed: number };
  deliverableCounts: { total: number; done: number };
  /** First name of the project manager — the client's main contact. */
  managerName: string | null;
  updatedAt: string;
}

export interface PortalMilestoneDto {
  id: string;
  name: string;
  dueDate: string | null;
  status: MilestoneStatus;
  completedAt: string | null;
  /** Due date passed (or missed) and not completed. */
  overdue: boolean;
  deliverables: { total: number; done: number };
}

/** A client-visible task (deliverable). Assignee is a first name only; no estimates, time or internal notes. */
export interface PortalTaskDto {
  id: string;
  key: string;
  title: string;
  type: TaskType;
  status: PortalTaskStatus;
  projectId: string;
  projectName: string;
  milestoneId: string | null;
  dueDate: string | null;
  completedAt: string | null;
  assigneeName: string | null;
  /** Number of messages in the client-visible discussion. */
  commentCount: number;
  createdAt: string;
  updatedAt: string;
}

export type PortalAuthorKind = 'TEAM' | 'CLIENT';

export interface PortalCommentDto {
  id: string;
  body: string;
  /** Team members are shown by first name; people from the client's organisation by full name. */
  author: { name: string; kind: PortalAuthorKind } | null;
  isMine: boolean;
  createdAt: string;
  editedAt: string | null;
}

export interface PortalTaskDetailDto extends PortalTaskDto {
  /** True for support requests (raised through the portal). */
  isRequest: boolean;
  /** The request text — only for support requests (deliverable descriptions are internal). */
  description: string | null;
  priority: TaskPriority | null;
  requestedBy: { name: string; isMe: boolean } | null;
  comments: PortalCommentDto[];
}

export type PortalActivityKind = 'MILESTONE_COMPLETED' | 'TASK_STATUS' | 'COMMENT';

export interface PortalActivityDto {
  id: string;
  kind: PortalActivityKind;
  at: string;
  project: { id: string; name: string };
  task: { id: string; key: string; title: string } | null;
  milestone: { id: string; name: string } | null;
  /** TASK_STATUS: the client-facing status the task moved to. */
  status: PortalTaskStatus | null;
  /** COMMENT: who wrote it and a short excerpt. */
  author: { name: string; kind: PortalAuthorKind; isMe: boolean } | null;
  excerpt: string | null;
}

export interface PortalProjectDetailDto extends PortalProjectDto {
  milestones: PortalMilestoneDto[];
  deliverables: PortalTaskDto[];
  activity: PortalActivityDto[];
}

export interface PortalSupportRequestDto {
  id: string;
  key: string;
  title: string;
  status: PortalTaskStatus;
  priority: TaskPriority;
  project: { id: string; name: string };
  requestedBy: { name: string; isMe: boolean } | null;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface PortalInvoiceDto {
  id: string;
  number: string;
  /** Stored status; unpaid past-due invoices also have `isOverdue`. */
  status: InvoiceStatus;
  isOverdue: boolean;
  issueDate: string;
  dueDate: string;
  currency: string;
  total: string;
  amountPaid: string;
  balanceDue: string;
  projectName: string | null;
}

export interface PortalPaymentDto {
  id: string;
  receiptNumber: string | null;
  receivedAt: string;
  amount: string;
  currency: string;
  method: PaymentMethod;
  status: PaymentStatus;
  reference: string | null;
  invoice: { id: string; number: string } | null;
}

/** Same content as the invoice document (seller/buyer snapshots, items, taxes, totals). */
export interface PortalInvoiceDetailDto extends PortalInvoiceDto {
  taxMode: TaxMode;
  placeOfSupplyStateCode: string | null;
  subtotal: string;
  discountTotal: string;
  taxableAmount: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  taxTotal: string;
  notes: string | null;
  terms: string | null;
  exportNote: string | null;
  seller: PartySnapshot;
  buyer: PartySnapshot;
  project: { id: string; code: string; name: string } | null;
  items: InvoiceItemDto[];
  payments: PortalPaymentDto[];
  issuedAt: string | null;
  /** True when a balance is due and online payment can be attempted. */
  canPay: boolean;
}

export interface PortalPayLinkDto {
  url: string;
  expiresAt: string | null;
}

// ───────────────────────────── DTOs (staff) ─────────────────────────────

export interface PortalUserDto {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  status: MembershipStatus;
  lastActiveAt: string | null;
  joinedAt: string;
  /** When portal access was granted. */
  grantedAt: string;
}

export interface PortalInvitationDto {
  id: string;
  email: string;
  /** PENDING or EXPIRED (accepted invitations appear as users; revoked ones are hidden). */
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  invitedByName: string | null;
}

export interface PortalContactOptionDto {
  id: string;
  name: string;
  email: string;
  designation: string | null;
  isPrimary: boolean;
  /** Whether this contact already uses the portal or has a pending invitation. */
  portalStatus: 'USER' | 'INVITED' | null;
}

export interface ClientPortalUsersDto {
  client: { id: string; name: string };
  users: PortalUserDto[];
  invitations: PortalInvitationDto[];
  contacts: PortalContactOptionDto[];
  visibleProjects: number;
}

export interface InvitePortalUserResponse {
  invitation: PortalInvitationDto;
  inviteUrl: string;
  /** False when SMTP isn't configured — share `inviteUrl` directly. */
  emailSent: boolean;
}

export interface PortalClientSummaryDto {
  id: string;
  name: string;
  status: ClientStatus;
  activeUsers: number;
  pendingInvitations: number;
  visibleProjects: number;
  totalProjects: number;
  lastActiveAt: string | null;
}

export interface PortalAdminProjectDto {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  client: { id: string; name: string } | null;
  clientPortalVisible: boolean;
  clientVisibleTasks: number;
  /** Whether the current user may change the project's portal visibility. */
  canManage: boolean;
}

export interface PortalAdminTaskDto {
  id: string;
  key: string;
  clientVisible: boolean;
  project: { id: string; code: string; name: string; clientPortalVisible: boolean };
  client: { id: string; name: string } | null;
  /** Active portal users of the project's client. */
  portalUsers: number;
  canEdit: boolean;
  canComment: boolean;
}

export interface PortalAdminCommentDto {
  id: string;
  body: string;
  author: { name: string; kind: PortalAuthorKind } | null;
  isMine: boolean;
  createdAt: string;
}
