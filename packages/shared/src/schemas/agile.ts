import { z } from 'zod';
import { SPRINT_STATUSES, type SprintStatus, type TaskStatus, type TaskType } from '../enums';
import { listQuerySchema, optionalText } from './common';
import type { ProjectRef, TaskDto, TaskRef } from './projects';

// Zod schemas & DTOs for the agile module (sprints & releases). Shared by API validation and web forms.

export const RELEASE_STATUSES = ['PLANNED', 'IN_PROGRESS', 'RELEASED', 'CANCELLED'] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];
/** Statuses that can be set with `PATCH /releases/:id` — RELEASED is only reachable via `POST /releases/:id/release`. */
export const EDITABLE_RELEASE_STATUSES = ['PLANNED', 'IN_PROGRESS', 'CANCELLED'] as const;
export type EditableReleaseStatus = (typeof EDITABLE_RELEASE_STATUSES)[number];

/** Task statuses that can appear in the planning backlog (DONE work is never planned). */
export const PLANNABLE_TASK_STATUSES = [
  'BACKLOG',
  'TODO',
  'IN_PROGRESS',
  'CODE_REVIEW',
  'TESTING',
  'BLOCKED',
] as const;

/** Longest sprint accepted (keeps burndown series bounded). */
export const MAX_SPRINT_DAYS = 365;
/** Most tasks that can be added to a sprint or release in one request. */
export const MAX_SCOPE_BATCH = 200;

/** Release-notes sections, in order. Each task type belongs to exactly one section. */
export const CHANGELOG_SECTIONS: readonly {
  key: string;
  emoji: string;
  title: string;
  types: readonly TaskType[];
}[] = [
  { key: 'features', emoji: '✨', title: 'Features', types: ['FEATURE', 'STORY', 'EPIC'] },
  { key: 'improvements', emoji: '🛠', title: 'Improvements', types: ['IMPROVEMENT', 'TASK'] },
  { key: 'fixes', emoji: '🐞', title: 'Bug fixes', types: ['BUG'] },
  { key: 'support', emoji: '🙋', title: 'Support', types: ['SUPPORT'] },
];

/** Comma separated list of enum values in a query string: `?status=PLANNED,ACTIVE`. */
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)))
    .optional();

/** Calendar date (YYYY-MM-DD); empty string → null. */
const optionalDay = z
  .union([z.iso.date(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const dayDiff = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function checkSprintDates(v: { startDate?: string | null; endDate?: string | null }, ctx: z.RefinementCtx) {
  if (!v.startDate || !v.endDate) return;
  const days = dayDiff(v.startDate, v.endDate);
  if (days < 0)
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'End date must be on or after the start date',
    });
  else if (days > MAX_SPRINT_DAYS)
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: `A sprint can be at most ${MAX_SPRINT_DAYS} days long`,
    });
}

const taskIds = z
  .array(z.uuid())
  .min(1, 'Select at least one task')
  .max(MAX_SCOPE_BATCH, `Add at most ${MAX_SCOPE_BATCH} tasks at a time`)
  .transform((ids) => [...new Set(ids)]);

// ─────────────────────────── Sprints ───────────────────────────

const sprintName = z.string().trim().min(1, 'Name is required').max(80);
const sprintGoal = optionalText(1000);

export const createSprintSchema = z
  .object({
    projectId: z.uuid(),
    /** Defaults to "Sprint N" (the next number in the project). */
    name: z
      .string()
      .trim()
      .max(80)
      .optional()
      .transform((v) => v || undefined),
    goal: sprintGoal,
    startDate: optionalDay,
    endDate: optionalDay,
  })
  .superRefine(checkSprintDates);
export type CreateSprintInput = z.infer<typeof createSprintSchema>;
export type CreateSprintFormValues = z.input<typeof createSprintSchema>;

export const updateSprintSchema = z
  .object({ name: sprintName, goal: sprintGoal, startDate: optionalDay, endDate: optionalDay })
  .partial()
  .superRefine(checkSprintDates);
export type UpdateSprintInput = z.infer<typeof updateSprintSchema>;
export type UpdateSprintFormValues = z.input<typeof updateSprintSchema>;

export const SPRINT_SORT_FIELDS = [
  'createdAt',
  'name',
  'startDate',
  'endDate',
  'startedAt',
  'completedAt',
  'status',
] as const;

export const sprintListQuerySchema = listQuerySchema.extend({
  projectId: z.uuid().optional(),
  status: csvEnum(SPRINT_STATUSES),
});
export type SprintListQuery = z.infer<typeof sprintListQuerySchema>;

/** Tasks to add to a sprint / release (duplicates are ignored). */
export const scopeTasksSchema = z.object({ taskIds });
export type ScopeTasksInput = z.infer<typeof scopeTasksSchema>;

export const startSprintSchema = z
  .object({
    /** Defaults to today in the company's timezone. May be back-dated. */
    startDate: optionalDay,
    endDate: z.iso.date({ error: 'Pick an end date' }),
    /** Optional goal update at kick-off; omit to keep the current goal. */
    goal: sprintGoal,
  })
  .superRefine(checkSprintDates);
export type StartSprintInput = z.infer<typeof startSprintSchema>;
export type StartSprintFormValues = z.input<typeof startSprintSchema>;

export const completeSprintSchema = z.object({
  /** Where unfinished tasks go: `backlog` (no sprint) or the id of a planned sprint in the same project. */
  moveOpenTasksTo: z.union([z.literal('backlog'), z.uuid()]).default('backlog'),
});
export type CompleteSprintInput = z.infer<typeof completeSprintSchema>;

export const sprintBacklogQuerySchema = z.object({
  projectId: z.uuid(),
  /** Task statuses to include (default BACKLOG,TODO). */
  status: csvEnum(PLANNABLE_TASK_STATUSES),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type SprintBacklogQuery = z.infer<typeof sprintBacklogQuerySchema>;

export const velocityQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(24).default(6) });
export type VelocityQuery = z.infer<typeof velocityQuerySchema>;

// ─────────────────────────── Releases ───────────────────────────

const releaseFields = {
  name: z.string().trim().min(1, 'Name is required').max(120),
  version: optionalText(40),
  targetDate: optionalDay,
  description: optionalText(5000),
  status: z.enum(EDITABLE_RELEASE_STATUSES),
};

export const createReleaseSchema = z.object({
  ...releaseFields,
  projectId: z.uuid(),
  status: releaseFields.status.default('PLANNED'),
});
export type CreateReleaseInput = z.infer<typeof createReleaseSchema>;
export type CreateReleaseFormValues = z.input<typeof createReleaseSchema>;

export const updateReleaseSchema = z.object({ ...releaseFields, notes: optionalText(20_000) }).partial();
export type UpdateReleaseInput = z.infer<typeof updateReleaseSchema>;
export type UpdateReleaseFormValues = z.input<typeof updateReleaseSchema>;

export const releaseActionSchema = z.object({
  /** Release notes (markdown). Defaults to the generated changelog. */
  notes: optionalText(20_000),
  /** Release even though some tasks are not DONE. */
  force: z.boolean().default(false),
});
export type ReleaseActionInput = z.infer<typeof releaseActionSchema>;
export type ReleaseActionFormValues = z.input<typeof releaseActionSchema>;

export const RELEASE_SORT_FIELDS = ['createdAt', 'name', 'targetDate', 'releasedAt', 'status'] as const;

export const releaseListQuerySchema = listQuerySchema.extend({
  projectId: z.uuid().optional(),
  status: csvEnum(RELEASE_STATUSES),
});
export type ReleaseListQuery = z.infer<typeof releaseListQuerySchema>;

export const releaseCandidatesQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ReleaseCandidatesQuery = z.infer<typeof releaseCandidatesQuerySchema>;

// ─────────────────────────── DTOs ───────────────────────────

export interface SprintRef {
  id: string;
  name: string;
  status: SprintStatus;
}

export interface ReleaseRef {
  id: string;
  name: string;
  version: string | null;
  status: ReleaseStatus;
}

/** A task with its sprint / release membership (agile views). */
export interface AgileTaskDto extends TaskDto {
  sprint: SprintRef | null;
  release: ReleaseRef | null;
}

export interface AgileTaskListDto {
  items: AgileTaskDto[];
  /** Matching tasks (may exceed `items.length` when the list is capped). */
  total: number;
  /** Story points of the returned items. */
  points: number;
}

export interface SprintStatsDto {
  totalTasks: number;
  doneTasks: number;
  /** Sum of story points (unestimated tasks count as 0). */
  totalPoints: number;
  donePoints: number;
  unestimatedTasks: number;
}

export interface SprintDto {
  id: string;
  projectId: string;
  project: ProjectRef;
  name: string;
  goal: string | null;
  status: SprintStatus;
  startDate: string | null;
  endDate: string | null;
  startedAt: string | null;
  completedAt: string | null;
  /** Story points in the sprint when it was started (null until then). */
  committedPoints: number | null;
  /** Totals over every task currently in the sprint (regardless of the caller's task visibility). */
  stats: SprintStatsDto;
  /** Active sprints: calendar days until the end date in the company timezone (0 = ends today, negative = overdue). */
  daysLeft: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface SprintColumnDto {
  status: TaskStatus;
  /** Tasks visible to the caller, in board order. */
  tasks: AgileTaskDto[];
  points: number;
}

/** Outcome of a completed sprint. */
export interface SprintSummaryDto {
  committedPoints: number;
  /** Story points of tasks completed by the time the sprint was completed. */
  completedPoints: number;
  completedTasks: number;
  /** Unfinished tasks moved out of the sprint when it was completed. */
  carriedOver: number;
  carriedOverPoints: number;
}

export interface SprintDetailDto extends SprintDto {
  /** One column per task status (BACKLOG → DONE). */
  columns: SprintColumnDto[];
  /** Tasks in the sprint that the caller cannot see (task visibility rules). */
  hiddenTaskCount: number;
  /** Completed sprints only. */
  summary: SprintSummaryDto | null;
}

export type SprintMoveTarget = { type: 'backlog' } | { type: 'sprint'; sprint: SprintRef };

/** Returned by `POST /sprints/:id/complete`. */
export interface SprintCompletionDto extends SprintSummaryDto {
  sprint: SprintDto;
  movedTo: SprintMoveTarget;
}

export interface BurndownDayDto {
  /** Calendar day (YYYY-MM-DD) in the company timezone; values are as of the end of the day. */
  date: string;
  /** Straight line from the committed points on the start date to 0 on the end date. */
  idealPoints: number;
  /** null for days that haven't happened yet. */
  remainingPoints: number | null;
  completedPoints: number | null;
  scopePoints: number | null;
}

/**
 * Burndown / burnup series for a sprint.
 *
 * Scope is derived from the sprint's CURRENT task membership (plus, for completed sprints, the tasks that
 * were carried over when it closed) and current story-point estimates — there are no historical scope
 * snapshots yet. Tasks added mid-sprint therefore count from day one and tasks removed mid-sprint are not
 * shown; completions are bucketed by each task's `completedAt`.
 */
export interface SprintBurndownDto {
  sprintId: string;
  status: SprintStatus;
  /** IANA timezone used for day buckets (the company's). */
  timezone: string;
  startDate: string | null;
  endDate: string | null;
  committedPoints: number | null;
  scopePoints: number;
  completedPoints: number;
  remainingPoints: number;
  /** How scope is determined — see the type docs. */
  scopeBasis: 'current_membership';
  /** Empty until the sprint has started. */
  days: BurndownDayDto[];
}

export interface VelocitySprintDto {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  completedAt: string | null;
  committedPoints: number;
  completedPoints: number;
}

export interface VelocityDto {
  projectId: string;
  /** Last N completed sprints, oldest first. */
  sprints: VelocitySprintDto[];
  /** Average completed points per sprint (velocity); null without completed sprints. */
  average: number | null;
  averageCommitted: number | null;
}

export interface ReleaseStatsDto {
  totalTasks: number;
  doneTasks: number;
  totalPoints: number;
  donePoints: number;
  /** Done tasks / total tasks, 0–100 (100 once released with every task done). */
  progress: number;
}

export interface ReleaseDto {
  id: string;
  projectId: string;
  project: ProjectRef;
  name: string;
  version: string | null;
  description: string | null;
  status: ReleaseStatus;
  targetDate: string | null;
  releasedAt: string | null;
  /** Target date passed and not released/cancelled. */
  overdue: boolean;
  /** Totals over every task in the release (regardless of the caller's task visibility). */
  stats: ReleaseStatsDto;
  createdAt: string;
  updatedAt: string;
}

export interface ReleaseDetailDto extends ReleaseDto {
  /** Published (or drafted) release notes in markdown. */
  notes: string | null;
  /** Tasks visible to the caller. */
  tasks: AgileTaskDto[];
  hiddenTaskCount: number;
  /** Markdown changelog generated from the DONE tasks, grouped by `CHANGELOG_SECTIONS`. */
  changelog: string;
  /** Visible tasks that are not DONE (a warning when releasing). */
  openTasks: TaskRef[];
}
