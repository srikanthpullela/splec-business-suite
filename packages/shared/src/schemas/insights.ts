import { z } from 'zod';
import type { PermissionKey } from '../permissions';
import type {
  InvoiceStatus,
  ProjectStatus,
  TaskPriority,
  TaskStatus,
  TaskType,
} from '../enums';
import { listQuerySchema } from './common';

// Zod schemas + DTOs for the insights module (dashboard, notifications, audit logs, search).

// ───────────────────────────── Dashboard ─────────────────────────────

const isoDate = z.iso.date();

/** `GET /dashboard/summary?from&to` — both optional (defaults to the current month). */
export const dashboardQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: '`from` must be on or before `to`', path: ['from'] })
  .refine(
    (v) => !v.from || !v.to || new Date(v.to).getTime() - new Date(v.from).getTime() <= 5 * 366 * 86_400_000,
    { message: 'Period cannot exceed 5 years', path: ['to'] },
  );
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export interface DashboardWidgetDefinition {
  id: string;
  label: string;
  description: string;
  /** User needs AT LEAST ONE of these (empty = everyone with dashboard.view). */
  requiredPermissions: PermissionKey[];
  kind: 'kpis' | 'chart' | 'section';
}

const PROJECTS: PermissionKey[] = ['projects.view_all', 'projects.view_assigned'];
const TASKS: PermissionKey[] = ['tasks.view_all', 'tasks.view_assigned'];

export const DASHBOARD_WIDGETS = [
  { id: 'onboarding', label: 'Getting started', description: 'Setup checklist for new companies.', requiredPermissions: [], kind: 'section' },
  { id: 'kpis', label: 'Key metrics', description: 'Headline KPIs for projects, clients, people, tasks and finance.', requiredPermissions: [], kind: 'kpis' },
  { id: 'quick-actions', label: 'Quick actions', description: 'Shortcuts to create projects, leads, invoices and invite teammates.', requiredPermissions: [], kind: 'section' },
  { id: 'alerts', label: 'Alerts', description: 'Overdue invoices, over-budget projects, integration errors and trial status.', requiredPermissions: [], kind: 'section' },
  { id: 'finance-trend', label: 'Revenue & cash flow', description: 'Invoiced, collected, expenses and profit over the last 12 months.', requiredPermissions: ['finance.reports'], kind: 'chart' },
  { id: 'project-status', label: 'Project status', description: 'Distribution of projects by status.', requiredPermissions: PROJECTS, kind: 'chart' },
  { id: 'task-trend', label: 'Task completion trend', description: 'Tasks created vs completed over the last 8 weeks.', requiredPermissions: TASKS, kind: 'chart' },
  { id: 'employee-workload', label: 'Employee workload', description: 'Open and overdue tasks per team member.', requiredPermissions: ['tasks.view_all'], kind: 'chart' },
  { id: 'client-acquisition', label: 'Client acquisition', description: 'New clients per month.', requiredPermissions: ['clients.view'], kind: 'chart' },
  { id: 'lead-pipeline', label: 'Lead pipeline', description: 'Open leads and value by pipeline stage.', requiredPermissions: ['leads.view'], kind: 'chart' },
  { id: 'project-profitability', label: 'Project profitability', description: 'Contract value and invoicing vs expenses per project.', requiredPermissions: ['finance.reports'], kind: 'chart' },
  { id: 'active-projects', label: 'Active projects', description: 'Active projects ordered by due date with progress.', requiredPermissions: PROJECTS, kind: 'section' },
  { id: 'upcoming-deadlines', label: 'Upcoming deadlines', description: 'Projects, milestones and your tasks due in the next 14 days.', requiredPermissions: [], kind: 'section' },
  { id: 'overdue-projects', label: 'Overdue projects', description: 'Projects past their due date.', requiredPermissions: PROJECTS, kind: 'section' },
  { id: 'my-tasks', label: 'My tasks', description: 'Open tasks assigned to you.', requiredPermissions: [], kind: 'section' },
  { id: 'recently-completed', label: 'Recently completed', description: 'Tasks completed most recently.', requiredPermissions: TASKS, kind: 'section' },
  { id: 'team-workload', label: 'Team workload', description: 'Estimated open hours against weekly capacity.', requiredPermissions: ['tasks.view_all'], kind: 'section' },
  { id: 'recent-activity', label: 'Recent activity', description: 'Latest changes across the company.', requiredPermissions: [], kind: 'section' },
  { id: 'outstanding-payments', label: 'Outstanding payments', description: 'Invoices awaiting payment.', requiredPermissions: ['invoices.view'], kind: 'section' },
  { id: 'upcoming-invoices', label: 'Upcoming invoices', description: 'Drafts and invoices due in the next 14 days.', requiredPermissions: ['invoices.view'], kind: 'section' },
] as const satisfies readonly DashboardWidgetDefinition[];

export type DashboardWidgetId = (typeof DASHBOARD_WIDGETS)[number]['id'];
export const DASHBOARD_WIDGET_IDS = DASHBOARD_WIDGETS.map((w) => w.id) as [DashboardWidgetId, ...DashboardWidgetId[]];

export const dashboardLayoutSchema = z.object({
  widgets: z
    .array(z.object({ id: z.enum(DASHBOARD_WIDGET_IDS), visible: z.boolean() }))
    .max(DASHBOARD_WIDGET_IDS.length)
    .refine((w) => new Set(w.map((x) => x.id)).size === w.length, { message: 'Duplicate widget ids' }),
});
export type DashboardLayout = z.infer<typeof dashboardLayoutSchema>;

export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = {
  widgets: DASHBOARD_WIDGET_IDS.map((id) => ({ id, visible: true })),
};

/**
 * Merges a stored layout with the current widget catalog: keeps the stored order/visibility,
 * drops unknown ids and appends widgets added in newer releases (visible by default).
 */
export function normalizeDashboardLayout(stored: unknown): DashboardLayout {
  const parsed = dashboardLayoutSchema.safeParse(stored);
  const known = new Set<string>(DASHBOARD_WIDGET_IDS);
  const widgets = parsed.success ? parsed.data.widgets.filter((w) => known.has(w.id)) : [];
  const seen = new Set(widgets.map((w) => w.id));
  for (const id of DASHBOARD_WIDGET_IDS) if (!seen.has(id)) widgets.push({ id, visible: true });
  return { widgets };
}

/** Widgets the given permission set is allowed to see. */
export function widgetAllowed(id: DashboardWidgetId, permissions: readonly string[]): boolean {
  const def = DASHBOARD_WIDGETS.find((w) => w.id === id);
  if (!def) return false;
  const req = def.requiredPermissions as readonly string[];
  return req.length === 0 || req.some((p) => permissions.includes(p));
}

export interface DashboardKpis {
  totalProjects: number | null;
  activeProjects: number | null;
  completedProjects: number | null;
  onHoldProjects: number | null;
  delayedProjects: number | null;
  totalClients: number | null;
  activeClients: number | null;
  totalEmployees: number | null;
  /** Sum of contract value of non-cancelled projects (finance.reports only). */
  totalProjectValue: string | null;
  invoicedRevenue: string | null;
  paymentsReceived: string | null;
  outstandingInvoices: string | null;
  outstandingInvoicesCount: number | null;
  totalExpenses: string | null;
  /** Cash-basis estimate: payments received − approved/paid expenses in the period. */
  estimatedProfit: string | null;
  pendingTasks: number | null;
  overdueTasks: number | null;
  openBugs: number | null;
}

export interface MonthlyFinancePoint {
  month: string; // YYYY-MM
  label: string;
  invoiced: string;
  collected: string;
  expenses: string;
  profit: string;
}
export interface StatusCount<S extends string = string> {
  status: S;
  count: number;
}
export interface WeeklyTaskPoint {
  weekStart: string; // YYYY-MM-DD (Monday)
  label: string;
  created: number;
  completed: number;
}
export interface WorkloadItem {
  membershipId: string;
  name: string;
  avatarUrl: string | null;
  designation: string | null;
  openTasks: number;
  overdueTasks: number;
  estimatedHours: number;
  weeklyCapacityHours: number;
  /** estimatedHours / weeklyCapacityHours × 100, rounded. */
  utilizationPercent: number;
}
export interface MonthlyCountPoint {
  month: string;
  label: string;
  count: number;
}
export interface PipelineStagePoint {
  stageId: string;
  name: string;
  color: string | null;
  count: number;
  value: string;
}
export interface ProjectProfitabilityPoint {
  projectId: string;
  code: string;
  name: string;
  contractValue: string;
  invoiced: string;
  expenses: string;
  /** (contract value or invoiced, whichever is higher) − expenses. */
  margin: string;
}

export interface DashboardCharts {
  monthlyFinance: MonthlyFinancePoint[] | null;
  projectStatusDistribution: StatusCount<ProjectStatus>[] | null;
  taskCompletionTrend: WeeklyTaskPoint[] | null;
  employeeWorkload: WorkloadItem[] | null;
  clientAcquisition: MonthlyCountPoint[] | null;
  leadPipeline: PipelineStagePoint[] | null;
  projectProfitability: ProjectProfitabilityPoint[] | null;
}

export interface DashboardProjectItem {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  clientName: string | null;
  managerName: string | null;
  dueDate: string | null;
  progress: number; // 0..100
  totalTasks: number;
  doneTasks: number;
  isOverdue: boolean;
  daysOverdue: number;
  url: string;
}
export interface DashboardDeadlineItem {
  kind: 'project' | 'milestone' | 'task';
  id: string;
  title: string;
  subtitle: string | null;
  dueDate: string;
  status: string;
  url: string;
}
export interface DashboardTaskItem {
  id: string;
  key: string;
  title: string;
  type: TaskType;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  completedAt: string | null;
  projectId: string;
  projectName: string;
  assigneeName: string | null;
  isOverdue: boolean;
  url: string;
}
export interface DashboardActivityItem {
  id: string;
  actorName: string | null;
  action: string;
  summary: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  url: string | null;
}
export interface DashboardInvoiceItem {
  id: string;
  number: string;
  clientName: string;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  total: string;
  balanceDue: string;
  currency: string;
  isOverdue: boolean;
  daysOverdue: number;
  url: string;
}
export interface DashboardAlert {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  description: string;
  url: string | null;
}

export interface DashboardSections {
  activeProjects: DashboardProjectItem[] | null;
  upcomingDeadlines: DashboardDeadlineItem[];
  overdueProjects: DashboardProjectItem[] | null;
  myTasks: DashboardTaskItem[] | null;
  recentlyCompletedTasks: DashboardTaskItem[] | null;
  teamWorkload: WorkloadItem[] | null;
  recentActivity: { source: 'audit' | 'tasks'; items: DashboardActivityItem[] } | null;
  outstandingPayments: DashboardInvoiceItem[] | null;
  upcomingInvoices: (DashboardInvoiceItem & { reason: 'draft' | 'due_soon' })[] | null;
  alerts: DashboardAlert[];
}

/** Live checks for the onboarding checklist (null = user can't see that area). */
export interface DashboardOnboarding {
  teamInvited: boolean | null;
  clientAdded: boolean | null;
  projectCreated: boolean | null;
  invoiceCreated: boolean | null;
  integrationConnected: boolean | null;
}

export interface DashboardSummaryDto {
  generatedAt: string;
  companyName: string;
  currency: string;
  timezone: string;
  period: { from: string; to: string };
  scope: {
    projects: 'all' | 'assigned' | null;
    tasks: 'all' | 'assigned' | null;
    finance: boolean;
    invoices: boolean;
    clients: boolean;
    leads: boolean;
    employees: boolean;
    audit: boolean;
  };
  kpis: DashboardKpis;
  charts: DashboardCharts;
  sections: DashboardSections;
  onboarding: DashboardOnboarding;
}

// ───────────────────────────── Notifications ─────────────────────────────

const boolish = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .optional()
  .transform((v) => v === true || v === 'true' || v === '1');

export const notificationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: boolish,
  /** Alias of `unreadOnly`. */
  unread: boolish,
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

// ───────────────────────────── Audit logs ─────────────────────────────

export const auditLogQuerySchema = listQuerySchema.extend({
  entityType: z.string().trim().max(100).optional(),
  actorUserId: z.uuid().optional(),
  action: z.string().trim().max(150).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

export interface AuditLogDto {
  id: string;
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string | null;
  changes: unknown;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface AuditLogFiltersDto {
  entityTypes: string[];
  actions: string[];
  actors: { userId: string; name: string }[];
}

// ───────────────────────────── Global search ─────────────────────────────

export const searchQuerySchema = z.object({
  q: z.string().trim().min(2, 'Type at least 2 characters').max(100),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const SEARCH_RESULT_TYPES = ['client', 'lead', 'project', 'task', 'employee', 'invoice'] as const;
export type SearchResultType = (typeof SEARCH_RESULT_TYPES)[number];

export interface SearchResultDto {
  type: SearchResultType;
  id: string;
  title: string;
  subtitle?: string;
  url: string;
}

export interface SearchResponseDto {
  results: SearchResultDto[];
}
