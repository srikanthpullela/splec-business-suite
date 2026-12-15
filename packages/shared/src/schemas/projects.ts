import { z } from 'zod';
import { attachmentIdsSchema, type AttachmentDto } from './attachments';
import {
  BILLING_TYPES,
  BUG_SEVERITIES,
  MILESTONE_STATUSES,
  PRIORITIES,
  PROJECT_MEMBER_ROLES,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TYPES,
  type BillingType,
  type BugSeverity,
  type MilestoneStatus,
  type Priority,
  type ProjectMemberRole,
  type ProjectStatus,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
} from '../enums';
import type { MemberRef } from '../types';
import { currencySchema, listQuerySchema, moneySchema, optionalDate, optionalText } from './common';

// Zod schemas for the Project Delivery module (projects, members, milestones, tasks, comments).
// Shared by API validation and web forms.

/** Comma separated list of enum values in a query string: `?status=TODO,IN_PROGRESS`. */
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)))
    .optional();

const nullableId = z.uuid().nullable().optional();
const meOrId = z.union([z.literal('me'), z.uuid()]);
const hours = z.coerce.number().finite().min(0).max(99_999).transform((n) => Math.round(n * 100) / 100);
const tagList = z.array(z.string().trim().min(1).max(40)).max(20);

export const PROJECT_CODE_REGEX = /^[A-Z][A-Z0-9]{1,9}$/;
export const projectCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PROJECT_CODE_REGEX, 'Code must be 2–10 uppercase letters/digits and start with a letter');

const datesInOrder = (start: string | null | undefined, end: string | null | undefined) => !start || !end || start.slice(0, 10) <= end.slice(0, 10);

// ─────────────────────────── Projects ───────────────────────────

export const projectMemberInputSchema = z.object({
  membershipId: z.uuid(),
  role: z.enum(PROJECT_MEMBER_ROLES).default('MEMBER'),
  allocationPercent: z.coerce.number().int().min(0).max(100).nullable().optional(),
});
export type ProjectMemberInput = z.infer<typeof projectMemberInputSchema>;

const projectFields = {
  name: z.string().trim().min(2, 'Name is required').max(160),
  code: z.union([projectCodeSchema, z.literal('').transform(() => undefined)]),
  clientId: nullableId,
  description: optionalText(10_000),
  category: optionalText(80),
  managerId: nullableId,
  status: z.enum(PROJECT_STATUSES),
  priority: z.enum(PRIORITIES),
  startDate: optionalDate,
  dueDate: optionalDate,
  contractValue: moneySchema.nullable().optional(),
  budget: moneySchema.nullable().optional(),
  currency: currencySchema,
  billingType: z.enum(BILLING_TYPES),
  tags: tagList,
  clientPortalVisible: z.boolean(),
};

export const createProjectSchema = z
  .object({
    ...projectFields,
    code: projectFields.code.optional(),
    status: projectFields.status.default('PLANNING'),
    priority: projectFields.priority.default('MEDIUM'),
    currency: projectFields.currency.optional(),
    billingType: projectFields.billingType.default('FIXED_PRICE'),
    tags: tagList.default([]),
    clientPortalVisible: z.boolean().default(false),
    members: z.array(projectMemberInputSchema).max(100).optional(),
  })
  .refine((v) => datesInOrder(v.startDate, v.dueDate), { message: 'Due date must be on or after the start date', path: ['dueDate'] });
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type CreateProjectFormValues = z.input<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object(projectFields)
  .partial()
  .refine((v) => datesInOrder(v.startDate, v.dueDate), { message: 'Due date must be on or after the start date', path: ['dueDate'] });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const PROJECT_SORT_FIELDS = ['name', 'code', 'dueDate', 'startDate', 'createdAt', 'updatedAt', 'status', 'priority'] as const;

export const projectListQuerySchema = listQuerySchema.extend({
  status: csvEnum(PROJECT_STATUSES),
  clientId: z.uuid().optional(),
  managerId: meOrId.optional(),
  memberId: meOrId.optional(),
});
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;

export const updateProjectMemberSchema = z.object({
  role: z.enum(PROJECT_MEMBER_ROLES).optional(),
  allocationPercent: z.coerce.number().int().min(0).max(100).nullable().optional(),
});
export type UpdateProjectMemberInput = z.infer<typeof updateProjectMemberSchema>;

// ─────────────────────────── Milestones ───────────────────────────

const milestoneFields = {
  name: z.string().trim().min(2, 'Name is required').max(160),
  description: optionalText(5000),
  dueDate: optionalDate,
  status: z.enum(MILESTONE_STATUSES),
  amount: moneySchema.nullable().optional(),
  position: z.coerce.number().int().min(0).max(100_000),
};
export const createMilestoneSchema = z.object({
  ...milestoneFields,
  status: milestoneFields.status.default('PENDING'),
  position: milestoneFields.position.optional(),
});
export type CreateMilestoneInput = z.infer<typeof createMilestoneSchema>;
export const updateMilestoneSchema = z.object(milestoneFields).partial();
export type UpdateMilestoneInput = z.infer<typeof updateMilestoneSchema>;

export const milestoneListQuerySchema = listQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
  status: csvEnum(MILESTONE_STATUSES),
  projectId: z.uuid().optional(),
  dueBefore: z.iso.date().optional(),
  overdue: z.stringbool().optional(),
});
export type MilestoneListQuery = z.infer<typeof milestoneListQuerySchema>;

// ─────────────────────────── Tasks ───────────────────────────

const taskFields = {
  title: z.string().trim().min(1, 'Title is required').max(300),
  description: optionalText(50_000),
  type: z.enum(TASK_TYPES),
  status: z.enum(TASK_STATUSES),
  priority: z.enum(TASK_PRIORITIES),
  severity: z.enum(BUG_SEVERITIES).nullable().optional(),
  assigneeId: nullableId,
  reporterId: nullableId,
  parentId: nullableId,
  epicId: nullableId,
  milestoneId: nullableId,
  startDate: optionalDate,
  dueDate: optionalDate,
  estimateHours: hours.nullable().optional(),
  actualHours: hours.nullable().optional(),
  storyPoints: z.coerce.number().int().min(0).max(1000).nullable().optional(),
  labels: tagList,
  reproSteps: optionalText(20_000),
  environment: optionalText(300),
};

export const createTaskSchema = z
  .object({
    ...taskFields,
    projectId: z.uuid(),
    sprintId: z.uuid().optional(),
    type: taskFields.type.default('TASK'),
    status: taskFields.status.default('TODO'),
    priority: taskFields.priority.default('MEDIUM'),
    labels: tagList.default([]),
    /** Screenshots uploaded while writing the ticket. */
    attachmentIds: attachmentIdsSchema,
  })
  .refine((v) => datesInOrder(v.startDate, v.dueDate), { message: 'Due date must be on or after the start date', path: ['dueDate'] });
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type CreateTaskFormValues = z.input<typeof createTaskSchema>;

export const updateTaskSchema = z
  .object(taskFields)
  .partial()
  .refine((v) => datesInOrder(v.startDate, v.dueDate), { message: 'Due date must be on or after the start date', path: ['dueDate'] });
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const TASK_SORT_FIELDS = ['createdAt', 'updatedAt', 'dueDate', 'priority', 'number', 'position', 'title', 'status', 'type'] as const;

const taskFilterFields = {
  projectId: z.uuid().optional(),
  status: csvEnum(TASK_STATUSES),
  type: csvEnum(TASK_TYPES),
  priority: csvEnum(TASK_PRIORITIES),
  severity: csvEnum(BUG_SEVERITIES),
  /** `me`, `unassigned` or a membership id. */
  assigneeId: z.union([z.literal('me'), z.literal('unassigned'), z.uuid()]).optional(),
  reporterId: meOrId.optional(),
  dueBefore: z.iso.date().optional(),
  overdue: z.stringbool().optional(),
  /** Parent task id, or `none` for top-level tasks only. */
  parentId: z.union([z.literal('none'), z.uuid()]).optional(),
  milestoneId: z.uuid().optional(),
  epicId: z.uuid().optional(),
  label: z.string().trim().max(40).optional(),
};

export const taskListQuerySchema = listQuerySchema.extend(taskFilterFields);
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

export const taskBoardQuerySchema = z.object({ ...taskFilterFields, q: z.string().trim().max(200).optional() });
export type TaskBoardQuery = z.infer<typeof taskBoardQuerySchema>;

/**
 * Kanban move. `afterId` = the card that should end up directly above the moved card,
 * `beforeId` = the card directly below it. Omit both to append to the bottom of the column.
 */
export const moveTaskSchema = z.object({
  status: z.enum(TASK_STATUSES),
  beforeId: z.uuid().nullable().optional(),
  afterId: z.uuid().nullable().optional(),
});
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;

export const taskCommentSchema = z.object({ body: z.string().trim().min(1, 'Comment cannot be empty').max(10_000) });
export type TaskCommentInput = z.infer<typeof taskCommentSchema>;

export const taskDependencySchema = z.object({ dependsOnTaskId: z.uuid() });
export type TaskDependencyInput = z.infer<typeof taskDependencySchema>;

// ─────────────────────────── Health ───────────────────────────

export type ProjectHealthStatus = 'healthy' | 'at_risk' | 'critical';
export type HealthIndicatorStatus = 'good' | 'warning' | 'critical' | 'na';
export type HealthIndicatorKey = 'task_completion' | 'milestones' | 'deadline_adherence' | 'budget' | 'open_bugs' | 'team_workload';

/** Relative weights of each indicator in the overall score (renormalised over applicable indicators). */
export const DEFAULT_HEALTH_WEIGHTS: Record<HealthIndicatorKey, number> = {
  task_completion: 25,
  deadline_adherence: 25,
  milestones: 15,
  budget: 15,
  open_bugs: 10,
  team_workload: 10,
};
/** A member with more open tasks than this (across all projects) is flagged as overloaded. */
export const WORKLOAD_OPEN_TASK_LIMIT = 15;

export interface HealthIndicatorDto {
  key: HealthIndicatorKey;
  label: string;
  /** Headline number for the indicator (percentage or count); null when not applicable. */
  value: number | null;
  /** 0–100 sub-score; null when not applicable. */
  score: number | null;
  weight: number;
  status: HealthIndicatorStatus;
  detail: string;
}

export interface ProjectHealthDto {
  score: number;
  status: ProjectHealthStatus;
  indicators: HealthIndicatorDto[];
  warnings: string[];
}

export interface ProjectHealthSummary {
  score: number;
  status: ProjectHealthStatus;
}

// ─────────────────────────── DTOs ───────────────────────────

export interface ProjectRef {
  id: string;
  code: string;
  name: string;
}

export interface TaskCounts {
  total: number;
  done: number;
  open: number;
  overdue: number;
}

export interface ProjectDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  status: ProjectStatus;
  priority: Priority;
  billingType: BillingType;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  contractValue: string | null;
  budget: string | null;
  currency: string;
  tags: string[];
  clientPortalVisible: boolean;
  client: { id: string; name: string } | null;
  manager: MemberRef | null;
  memberCount: number;
  taskCounts: TaskCounts;
  /** Done tasks / total tasks (100 when the project is completed). */
  progress: number;
  health: ProjectHealthSummary;
  /** Current user's role on the project (null when not a member). */
  myRole: ProjectMemberRole | null;
  /** Whether the current user may edit the project, its team and milestones. */
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMemberDto {
  id: string;
  membershipId: string;
  role: ProjectMemberRole;
  allocationPercent: number | null;
  member: MemberRef;
  openTaskCount: number;
  createdAt: string;
}

export interface ProjectDetailDto extends ProjectDto {
  health: ProjectHealthDto;
  members: ProjectMemberDto[];
  /** Sum of APPROVED/PAID expenses linked to the project. */
  spent: string;
  milestoneCounts: { total: number; completed: number; overdue: number };
}

export interface ProjectSummaryDto {
  total: number;
  active: number;
  overdue: number;
  byStatus: Record<ProjectStatus, number>;
}

export interface MilestoneDto {
  id: string;
  projectId: string;
  project: ProjectRef;
  name: string;
  description: string | null;
  dueDate: string | null;
  status: MilestoneStatus;
  completedAt: string | null;
  amount: string | null;
  position: number;
  /** Due date passed and not completed. */
  overdue: boolean;
  taskCounts: { total: number; done: number };
  createdAt: string;
  updatedAt: string;
}

export interface TaskRef {
  id: string;
  key: string;
  title: string;
  type: TaskType;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: MemberRef | null;
}

export interface TaskDto {
  id: string;
  key: string;
  number: number;
  projectId: string;
  project: ProjectRef;
  title: string;
  type: TaskType;
  status: TaskStatus;
  priority: TaskPriority;
  severity: BugSeverity | null;
  assignee: MemberRef | null;
  reporter: MemberRef | null;
  parentId: string | null;
  epicId: string | null;
  milestoneId: string | null;
  startDate: string | null;
  dueDate: string | null;
  estimateHours: string | null;
  actualHours: string | null;
  storyPoints: number | null;
  labels: string[];
  position: number;
  environment: string | null;
  completedAt: string | null;
  overdue: boolean;
  subtaskCount: number;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TaskDetailDto extends TaskDto {
  description: string | null;
  reproSteps: string | null;
  parent: TaskRef | null;
  epic: TaskRef | null;
  milestone: { id: string; name: string; dueDate: string | null; status: MilestoneStatus } | null;
  subtasks: TaskRef[];
  /** Tasks this task depends on (is blocked by). */
  dependsOn: TaskRef[];
  /** Tasks that depend on this task. */
  blocks: TaskRef[];
  /** Screenshots and files, oldest first. */
  attachments: AttachmentDto[];
}

export interface TaskCommentDto {
  id: string;
  taskId: string;
  body: string;
  author: MemberRef | null;
  editedAt: string | null;
  createdAt: string;
  /** True when the current user wrote the comment (may edit/delete). */
  isMine: boolean;
}

export type TaskActivityType =
  | 'CREATED'
  | 'STATUS_CHANGED'
  | 'ASSIGNED'
  | 'UPDATED'
  | 'COMMENTED'
  | 'DEPENDENCY_ADDED'
  | 'DEPENDENCY_REMOVED'
  | 'COMMIT_LINKED'
  | 'ATTACHMENT_ADDED'
  | 'ATTACHMENT_REMOVED';

export interface TaskActivityDto {
  id: string;
  taskId: string;
  type: TaskActivityType;
  /**
   * STATUS_CHANGED: { from, to } · ASSIGNED: { from, to, fromName, toName } ·
   * UPDATED: { changes: { field: { from, to } } } · COMMENTED: { commentId, excerpt } ·
   * DEPENDENCY_*: { taskId, key }
   */
  data: Record<string, unknown> | null;
  actor: MemberRef | null;
  createdAt: string;
}

export interface BoardColumnDto {
  status: TaskStatus;
  tasks: TaskDto[];
  total: number;
}

export interface BoardDto {
  columns: BoardColumnDto[];
  /** True when at least one column had more tasks than the cap. */
  truncated: boolean;
}
