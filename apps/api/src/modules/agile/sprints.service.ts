import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  MAX_SPRINT_DAYS,
  SPRINT_SORT_FIELDS,
  TASK_STATUSES,
  type AgileTaskListDto,
  type CompleteSprintInput,
  type CreateSprintInput,
  type ScopeTasksInput,
  type SprintBacklogQuery,
  type SprintBurndownDto,
  type SprintCompletionDto,
  type SprintDetailDto,
  type SprintDto,
  type SprintListQuery,
  type SprintMoveTarget,
  type SprintStatsDto,
  type SprintSummaryDto,
  type StartSprintInput,
  type TaskStatus,
  type UpdateSprintInput,
  type VelocityDto,
  type VelocityQuery,
} from '@splec/shared';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly, toDate } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { DeliveryAccess, badRef, todayUtc } from '../delivery/delivery-access';
import { taskKey } from '../delivery/mappers';
import {
  agileTaskInclude,
  badDates,
  companyTimeZone,
  keyList,
  lockProject,
  pluralize,
  promoteBacklogTasks,
  recordScopeMoves,
  scopeError,
  scopeTaskSelect,
  taskSearch,
  toAgileTaskDto,
} from './agile-common';
import {
  average,
  completionTime,
  computeBurndown,
  dayInZone,
  daysBetween,
  minDay,
  nextSprintName,
  points,
  type BurndownTask,
} from './agile-math';

const sprintInclude = {
  project: { select: { id: true, code: true, name: true } },
} satisfies Prisma.SprintInclude;
type SprintRow = Prisma.SprintGetPayload<{ include: typeof sprintInclude }>;

const EMPTY_STATS: SprintStatsDto = {
  totalTasks: 0,
  doneTasks: 0,
  totalPoints: 0,
  donePoints: 0,
  unestimatedTasks: 0,
};
const DEFAULT_BACKLOG_STATUSES: TaskStatus[] = ['BACKLOG', 'TODO'];
/** Upper bound of tasks returned on a sprint board. */
const DETAIL_TASK_CAP = 1000;

const sumPoints = (tasks: { storyPoints: number | null }[]) =>
  tasks.reduce((n, t) => n + points(t.storyPoints), 0);

function auditView(s: { name: string; goal: string | null; startDate: Date | null; endDate: Date | null }) {
  return { name: s.name, goal: s.goal, startDate: dateOnly(s.startDate), endDate: dateOnly(s.endDate) };
}

/**
 * Scrum sprints: planning (scope), start/complete lifecycle, board data, burndown/burnup and velocity.
 * Reads follow the delivery visibility rules (project visibility; task lists filtered by task visibility,
 * aggregates cover the whole sprint). Writes require `sprints.manage` and a visible project.
 */
@Injectable()
export class SprintsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly access: DeliveryAccess,
  ) {}

  // ─────────────────────────── Queries ───────────────────────────

  list(q: SprintListQuery) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      if (q.projectId) await this.access.visibleProject(tx, auth, q.projectId);
      const and: Prisma.SprintWhereInput[] = [{ tenantId, project: this.access.projectWhere(auth) }];
      if (q.projectId) and.push({ projectId: q.projectId });
      if (q.status?.length) and.push({ status: { in: q.status } });
      if (q.q) and.push({ name: { contains: q.q, mode: 'insensitive' } });
      const where: Prisma.SprintWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.sprint.findMany({
          where,
          include: sprintInclude,
          orderBy: [orderBy(q.sort, SPRINT_SORT_FIELDS, { createdAt: 'desc' }), { id: 'asc' }],
          ...pageArgs(q),
        }),
        tx.sprint.count({ where }),
      ]);
      const stats = await this.statsFor(
        tx,
        tenantId,
        rows.map((r) => r.id),
      );
      const today = await this.today(tx, tenantId);
      return paginated(
        rows.map((r) => this.toDto(r, stats.get(r.id), today)),
        total,
        q,
      );
    });
  }

  get(id: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.visibleSprint(tx, auth, id);
      return this.detail(tx, auth, id);
    });
  }

  /** Plannable work of a project: open, top-level, non-epic tasks that are not in a planned or active sprint. */
  backlog(q: SprintBacklogQuery): Promise<AgileTaskListDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.access.visibleProject(tx, auth, q.projectId);
      const and: Prisma.TaskWhereInput[] = [
        this.access.taskWhere(auth),
        {
          projectId: q.projectId,
          status: { in: q.status?.length ? q.status : DEFAULT_BACKLOG_STATUSES },
          parentId: null,
          type: { not: 'EPIC' },
        },
        { OR: [{ sprintId: null }, { sprint: { status: 'COMPLETED' } }] },
      ];
      if (q.q) and.push(taskSearch(q.q));
      const where: Prisma.TaskWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.task.findMany({
          where,
          include: agileTaskInclude,
          orderBy: [{ priority: 'desc' }, { position: 'asc' }, { createdAt: 'asc' }],
          take: q.limit,
        }),
        tx.task.count({ where }),
      ]);
      const today = todayUtc();
      const items = rows.map((r) => toAgileTaskDto(r, today));
      return { items, total, points: sumPoints(items) };
    });
  }

  burndown(id: string): Promise<SprintBurndownDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const s = await this.visibleSprint(tx, auth, id);
      const timezone = await companyTimeZone(tx, tenantId);
      const today = dayInZone(new Date(), timezone);
      const members = await tx.task.findMany({
        where: { tenantId, sprintId: id, deletedAt: null },
        select: { storyPoints: true, status: true, completedAt: true, updatedAt: true },
      });
      const carried = s.status === 'COMPLETED' ? await this.carriedOverTasks(tx, tenantId, s) : [];
      const tasks: BurndownTask[] = [
        ...members.map((t) => ({ points: points(t.storyPoints), completedAt: completionTime(t) })),
        ...carried.map((t) => ({ points: points(t.storyPoints), completedAt: null })),
      ];
      const plannedStart = dateOnly(s.startDate);
      const startedDay = s.startedAt ? dayInZone(s.startedAt, timezone) : null;
      const endDate = dateOnly(s.endDate);
      const base = {
        sprintId: s.id,
        status: s.status,
        timezone,
        endDate,
        committedPoints: s.committedPoints,
        scopeBasis: 'current_membership' as const,
      };
      const start =
        s.status === 'PLANNED'
          ? null
          : plannedStart && startedDay
            ? minDay(plannedStart, startedDay)
            : (plannedStart ?? startedDay);
      if (!start) {
        const scopePoints = tasks.reduce((n, t) => n + t.points, 0);
        const completedPoints = tasks.reduce((n, t) => n + (t.completedAt ? t.points : 0), 0);
        return {
          ...base,
          startDate: plannedStart,
          scopePoints,
          completedPoints,
          remainingPoints: scopePoints - completedPoints,
          days: [],
        };
      }
      const series = computeBurndown({
        startDate: start,
        endDate,
        today,
        closedAt: s.completedAt,
        committedPoints: s.committedPoints,
        timeZone: timezone,
        tasks,
      });
      return { ...base, startDate: start, ...series };
    });
  }

  velocity(projectId: string, q: VelocityQuery): Promise<VelocityDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.access.visibleProject(tx, auth, projectId);
      const sprints = await tx.sprint.findMany({
        where: { tenantId, projectId, status: 'COMPLETED' },
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
        take: q.limit,
      });
      const done = sprints.length
        ? await tx.task.findMany({
            where: { tenantId, sprintId: { in: sprints.map((s) => s.id) }, deletedAt: null, status: 'DONE' },
            select: { sprintId: true, storyPoints: true, status: true, completedAt: true, updatedAt: true },
          })
        : [];
      const rows = sprints.reverse().map((s) => {
        const closedAt = s.completedAt?.getTime() ?? Number.POSITIVE_INFINITY;
        const completed = done.filter(
          (t) =>
            t.sprintId === s.id && (completionTime(t)?.getTime() ?? Number.POSITIVE_INFINITY) <= closedAt,
        );
        return {
          id: s.id,
          name: s.name,
          startDate: dateOnly(s.startDate),
          endDate: dateOnly(s.endDate),
          completedAt: s.completedAt?.toISOString() ?? null,
          committedPoints: s.committedPoints ?? 0,
          completedPoints: sumPoints(completed),
        };
      });
      return {
        projectId,
        sprints: rows,
        average: average(rows.map((r) => r.completedPoints)),
        averageCommitted: average(rows.map((r) => r.committedPoints)),
      };
    });
  }

  // ─────────────────────────── Commands ───────────────────────────

  create(input: CreateSprintInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, input.projectId);
      const name =
        input.name ??
        nextSprintName(
          (
            await tx.sprint.findMany({ where: { tenantId, projectId: project.id }, select: { name: true } })
          ).map((s) => s.name),
        );
      const sprint = await tx.sprint.create({
        data: {
          tenantId,
          projectId: project.id,
          name,
          goal: input.goal ?? null,
          startDate: toDate(input.startDate) ?? null,
          endDate: toDate(input.endDate) ?? null,
        },
      });
      await this.audit.record(tx, {
        action: 'sprint.created',
        entityType: 'sprint',
        entityId: sprint.id,
        summary: `Created ${name} in ${project.code}`,
      });
      return this.detail(tx, auth, sprint.id);
    });
  }

  update(id: string, input: UpdateSprintInput) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const before = await this.visibleSprint(tx, auth, id);
      const start = input.startDate !== undefined ? input.startDate : dateOnly(before.startDate);
      const end = input.endDate !== undefined ? input.endDate : dateOnly(before.endDate);
      if (
        before.status === 'COMPLETED' &&
        (start !== dateOnly(before.startDate) || end !== dateOnly(before.endDate))
      ) {
        throw conflict('The dates of a completed sprint cannot be changed', 'SPRINT_COMPLETED');
      }
      if (before.status === 'ACTIVE' && (!start || !end))
        throw badDates('An active sprint needs both a start and an end date');
      if (start && end && end < start) throw badDates('End date must be on or after the start date');
      if (start && end && daysBetween(start, end) > MAX_SPRINT_DAYS)
        throw badDates(`A sprint can be at most ${MAX_SPRINT_DAYS} days long`);

      const after = await tx.sprint.update({
        where: { id },
        data: {
          name: input.name,
          goal: input.goal,
          startDate: toDate(input.startDate),
          endDate: toDate(input.endDate),
        },
        include: sprintInclude,
      });
      const changes = AuditService.diff(auditView(before), auditView(after));
      if (Object.keys(changes).length) {
        await this.audit.record(tx, {
          action: 'sprint.updated',
          entityType: 'sprint',
          entityId: id,
          summary: `Updated ${after.name} (${after.project.code})`,
          changes: changes as Prisma.InputJsonValue,
        });
      }
      return this.detail(tx, auth, id);
    });
  }

  /** Planned sprints only; their tasks return to the backlog. */
  remove(id: string) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const s = await this.visibleSprint(tx, auth, id);
      if (s.status !== 'PLANNED') throw conflict('Only planned sprints can be deleted', 'SPRINT_NOT_PLANNED');
      const tasks = await tx.task.findMany({
        where: { tenantId, sprintId: id },
        select: { id: true, deletedAt: true },
      });
      if (tasks.length) {
        await tx.task.updateMany({ where: { tenantId, sprintId: id }, data: { sprintId: null } });
        await recordScopeMoves(
          tx,
          auth,
          tasks
            .filter((t) => !t.deletedAt)
            .map((t) => ({
              taskId: t.id,
              kind: 'sprint' as const,
              from: s,
              to: null,
              reason: 'removed' as const,
            })),
        );
      }
      await tx.sprint.deleteMany({ where: { id, tenantId } });
      const returned = tasks.filter((t) => !t.deletedAt).length;
      await this.audit.record(tx, {
        action: 'sprint.deleted',
        entityType: 'sprint',
        entityId: id,
        summary: `Deleted ${s.name} (${s.project.code})${returned ? `; ${pluralize(returned, 'task')} returned to the backlog` : ''}`,
      });
    });
  }

  /** Adds tasks to the sprint (moving them out of other planned/active sprints). */
  addTasks(id: string, input: ScopeTasksInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const s = await this.visibleSprint(tx, auth, id);
      if (s.status === 'COMPLETED')
        throw conflict('Tasks cannot be added to a completed sprint', 'SPRINT_COMPLETED');
      const tasks = await tx.task.findMany({
        where: { AND: [{ id: { in: input.taskIds } }, this.access.taskWhere(auth)] },
        select: scopeTaskSelect,
      });
      const found = new Set(tasks.map((t) => t.id));
      const missing = input.taskIds.filter((taskId) => !found.has(taskId));
      if (missing.length)
        throw scopeError(`${pluralize(missing.length, 'task')} could not be found`, 'INVALID_TASK', missing);
      const foreign = tasks.filter((t) => t.projectId !== s.projectId);
      if (foreign.length) {
        throw scopeError(
          `Only ${s.project.code} tasks can be added to ${s.name} (${keyList(foreign)} ${foreign.length === 1 ? 'belongs' : 'belong'} to another project)`,
          'TASK_OTHER_PROJECT',
          foreign.map((t) => t.id),
        );
      }
      const done = tasks.filter((t) => t.status === 'DONE');
      if (done.length)
        throw scopeError(
          `Completed tasks cannot be added to a sprint (${keyList(done)})`,
          'TASK_DONE',
          done.map((t) => t.id),
        );

      const moving = tasks.filter((t) => t.sprintId !== s.id);
      if (moving.length) {
        await tx.task.updateMany({
          where: { tenantId, id: { in: moving.map((t) => t.id) } },
          data: { sprintId: s.id },
        });
        await recordScopeMoves(
          tx,
          auth,
          moving.map((t) => ({
            taskId: t.id,
            kind: 'sprint' as const,
            from: t.sprint,
            to: s,
            reason: 'added' as const,
          })),
        );
        if (s.status === 'ACTIVE') await promoteBacklogTasks(tx, auth, this.events, moving, s.projectId);
        await this.audit.record(tx, {
          action: 'sprint.tasks_added',
          entityType: 'sprint',
          entityId: s.id,
          summary: `Added ${pluralize(moving.length, 'task')} to ${s.name} (${s.project.code})${s.status === 'ACTIVE' ? ' after it started' : ''}`,
          changes: {
            taskIds: moving.map((t) => t.id),
            keys: moving.map((t) => taskKey(t.project.code, t.number)),
          },
        });
      }
      return this.detail(tx, auth, s.id);
    });
  }

  /** Returns a task from a planned/active sprint to the backlog. */
  removeTask(id: string, taskId: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const s = await this.visibleSprint(tx, auth, id);
      if (s.status === 'COMPLETED')
        throw conflict('Tasks cannot be removed from a completed sprint', 'SPRINT_COMPLETED');
      const task = await tx.task.findFirst({
        where: { AND: [{ id: taskId, sprintId: id }, this.access.taskWhere(auth)] },
        select: { id: true, number: true },
      });
      if (!task) throw notFound('Task');
      await tx.task.update({ where: { id: taskId }, data: { sprintId: null } });
      await recordScopeMoves(tx, auth, [{ taskId, kind: 'sprint', from: s, to: null, reason: 'removed' }]);
      const key = taskKey(s.project.code, task.number);
      await this.audit.record(tx, {
        action: 'sprint.task_removed',
        entityType: 'sprint',
        entityId: id,
        summary: `Removed ${key} from ${s.name}`,
        changes: { taskId, key },
      });
    });
  }

  start(id: string, input: StartSprintInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const visible = await this.visibleSprint(tx, auth, id);
      await lockProject(tx, visible.projectId);
      const s = assertFound(
        await tx.sprint.findFirst({ where: { id, tenantId }, include: sprintInclude }),
        'Sprint',
      );
      if (s.status !== 'PLANNED')
        throw conflict(
          s.status === 'ACTIVE' ? `${s.name} has already started` : `${s.name} is already completed`,
          'SPRINT_NOT_PLANNED',
        );
      const active = await tx.sprint.findFirst({
        where: { tenantId, projectId: s.projectId, status: 'ACTIVE' },
        select: { name: true },
      });
      if (active)
        throw conflict(
          `${active.name} is still active in ${s.project.code}. Complete it before starting another sprint.`,
          'ACTIVE_SPRINT_EXISTS',
        );
      const tasks = await tx.task.findMany({
        where: { tenantId, sprintId: id, deletedAt: null },
        select: scopeTaskSelect,
      });
      if (!tasks.length)
        throw new BadRequestException({
          message: 'Add at least one task to the sprint before starting it',
          code: 'SPRINT_EMPTY',
        });

      const today = await this.today(tx, tenantId);
      const startDate = input.startDate ?? today;
      if (startDate > today)
        throw badDates('A sprint cannot start in the future — start it on the day it begins');
      if (input.endDate < today) throw badDates('The end date has already passed');
      if (daysBetween(startDate, input.endDate) > MAX_SPRINT_DAYS)
        throw badDates(`A sprint can be at most ${MAX_SPRINT_DAYS} days long`);

      const committedPoints = sumPoints(tasks);
      await tx.sprint.update({
        where: { id },
        data: {
          status: 'ACTIVE',
          startedAt: new Date(),
          startDate: toDate(startDate),
          endDate: toDate(input.endDate),
          committedPoints,
          ...(input.goal !== undefined ? { goal: input.goal } : {}),
        },
      });
      const promoted = await promoteBacklogTasks(tx, auth, this.events, tasks, s.projectId);
      await this.audit.record(tx, {
        action: 'sprint.started',
        entityType: 'sprint',
        entityId: id,
        summary: `Started ${s.name} (${s.project.code}) with ${pluralize(tasks.length, 'task')} · ${committedPoints} points`,
        changes: {
          startDate,
          endDate: input.endDate,
          committedPoints,
          taskCount: tasks.length,
          movedToTodo: promoted,
        },
      });
      await this.events.publish(tx, 'sprint.started', {
        sprintId: id,
        name: s.name,
        projectId: s.projectId,
        projectCode: s.project.code,
        startDate,
        endDate: input.endDate,
        committedPoints,
        taskCount: tasks.length,
        actorMembershipId: auth.membershipId,
      });
      return this.detail(tx, auth, id);
    });
  }

  complete(id: string, input: CompleteSprintInput): Promise<SprintCompletionDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const visible = await this.visibleSprint(tx, auth, id);
      await lockProject(tx, visible.projectId);
      const s = assertFound(
        await tx.sprint.findFirst({ where: { id, tenantId }, include: sprintInclude }),
        'Sprint',
      );
      if (s.status !== 'ACTIVE')
        throw conflict(
          s.status === 'PLANNED' ? `${s.name} hasn't started yet` : `${s.name} is already completed`,
          'SPRINT_NOT_ACTIVE',
        );

      let target: SprintRow | null = null;
      if (input.moveOpenTasksTo !== 'backlog') {
        target = await tx.sprint.findFirst({
          where: { id: input.moveOpenTasksTo, tenantId, projectId: s.projectId },
          include: sprintInclude,
        });
        if (!target || target.id === s.id)
          throw badRef(
            'Unfinished tasks can move to the backlog or to another sprint of this project',
            'INVALID_SPRINT',
          );
        if (target.status !== 'PLANNED')
          throw badRef(
            `Unfinished tasks can only move to a planned sprint (${target.name} is ${target.status.toLowerCase()})`,
            'INVALID_SPRINT',
          );
      }

      const now = new Date();
      const tasks = await tx.task.findMany({
        where: { tenantId, sprintId: id, deletedAt: null },
        select: { id: true, status: true, storyPoints: true },
      });
      const open = tasks.filter((t) => t.status !== 'DONE');
      const done = tasks.filter((t) => t.status === 'DONE');
      if (open.length) {
        await tx.task.updateMany({
          where: { tenantId, id: { in: open.map((t) => t.id) } },
          data: { sprintId: target?.id ?? null },
        });
        await recordScopeMoves(
          tx,
          auth,
          open.map((t) => ({
            taskId: t.id,
            kind: 'sprint' as const,
            from: s,
            to: target,
            reason: 'carried_over' as const,
          })),
          now,
        );
      }
      const updated = await tx.sprint.update({
        where: { id },
        data: { status: 'COMPLETED', completedAt: now },
        include: sprintInclude,
      });
      const summary: SprintSummaryDto = {
        committedPoints: s.committedPoints ?? 0,
        completedPoints: sumPoints(done),
        completedTasks: done.length,
        carriedOver: open.length,
        carriedOverPoints: sumPoints(open),
      };
      const movedTo: SprintMoveTarget = target
        ? { type: 'sprint', sprint: { id: target.id, name: target.name, status: target.status } }
        : { type: 'backlog' };
      const destination = target ? target.name : 'the backlog';
      await this.audit.record(tx, {
        action: 'sprint.completed',
        entityType: 'sprint',
        entityId: id,
        summary: `Completed ${s.name} (${s.project.code}): ${summary.completedPoints}/${summary.committedPoints} points done${open.length ? `, ${pluralize(open.length, 'task')} moved to ${destination}` : ''}`,
        changes: { ...summary, movedTo: target?.id ?? 'backlog' },
      });
      await this.events.publish(tx, 'sprint.completed', {
        sprintId: id,
        name: s.name,
        projectId: s.projectId,
        projectCode: s.project.code,
        ...summary,
        movedToSprintId: target?.id ?? null,
        actorMembershipId: auth.membershipId,
      });
      const stats = await this.statsFor(tx, tenantId, [id]);
      return {
        ...summary,
        sprint: this.toDto(updated, stats.get(id), await this.today(tx, tenantId)),
        movedTo,
      };
    });
  }

  // ─────────────────────────── Internals ───────────────────────────

  private async visibleSprint(tx: Tx, auth: AuthContext, id: string): Promise<SprintRow> {
    const s = await tx.sprint.findFirst({
      where: { id, tenantId: auth.tenantId!, project: this.access.projectWhere(auth) },
      include: sprintInclude,
    });
    return assertFound(s, 'Sprint');
  }

  private async today(tx: Tx, tenantId: string) {
    return dayInZone(new Date(), await companyTimeZone(tx, tenantId));
  }

  private async detail(tx: Tx, auth: AuthContext, id: string): Promise<SprintDetailDto> {
    const tenantId = auth.tenantId!;
    const s = assertFound(
      await tx.sprint.findFirst({ where: { id, tenantId }, include: sprintInclude }),
      'Sprint',
    );
    const visible: Prisma.TaskWhereInput = { AND: [{ sprintId: id }, this.access.taskWhere(auth)] };
    const [rows, visibleCount, stats] = await Promise.all([
      tx.task.findMany({
        where: visible,
        include: agileTaskInclude,
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        take: DETAIL_TASK_CAP,
      }),
      tx.task.count({ where: visible }),
      this.statsFor(tx, tenantId, [id]),
    ]);
    const now = todayUtc();
    const tasks = rows.map((r) => toAgileTaskDto(r, now));
    const sprintStats = stats.get(id) ?? EMPTY_STATS;
    return {
      ...this.toDto(s, sprintStats, await this.today(tx, tenantId)),
      columns: TASK_STATUSES.map((status) => {
        const list = tasks.filter((t) => t.status === status);
        return { status, tasks: list, points: sumPoints(list) };
      }),
      hiddenTaskCount: Math.max(0, sprintStats.totalTasks - visibleCount),
      summary: s.status === 'COMPLETED' ? await this.summaryOf(tx, tenantId, s) : null,
    };
  }

  private toDto(s: SprintRow, stats: SprintStatsDto | undefined, today: string): SprintDto {
    const endDate = dateOnly(s.endDate);
    return {
      id: s.id,
      projectId: s.projectId,
      project: s.project,
      name: s.name,
      goal: s.goal,
      status: s.status,
      startDate: dateOnly(s.startDate),
      endDate,
      startedAt: s.startedAt?.toISOString() ?? null,
      completedAt: s.completedAt?.toISOString() ?? null,
      committedPoints: s.committedPoints,
      stats: stats ?? { ...EMPTY_STATS },
      daysLeft: s.status === 'ACTIVE' && endDate ? daysBetween(today, endDate) : null,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  /** Task / point totals per sprint (all non-deleted tasks, regardless of the caller's task visibility). */
  private async statsFor(
    tx: Tx,
    tenantId: string,
    sprintIds: string[],
  ): Promise<Map<string, SprintStatsDto>> {
    const out = new Map<string, SprintStatsDto>();
    if (!sprintIds.length) return out;
    const groups = await tx.task.groupBy({
      by: ['sprintId', 'status'],
      where: { tenantId, sprintId: { in: sprintIds }, deletedAt: null },
      _count: { _all: true, storyPoints: true },
      _sum: { storyPoints: true },
    });
    for (const g of groups) {
      if (!g.sprintId) continue;
      const s = out.get(g.sprintId) ?? { ...EMPTY_STATS };
      const n = g._count._all;
      const pts = g._sum.storyPoints ?? 0;
      s.totalTasks += n;
      s.totalPoints += pts;
      s.unestimatedTasks += n - g._count.storyPoints;
      if (g.status === 'DONE') {
        s.doneTasks += n;
        s.donePoints += pts;
      }
      out.set(g.sprintId, s);
    }
    return out;
  }

  private async summaryOf(tx: Tx, tenantId: string, s: SprintRow): Promise<SprintSummaryDto> {
    const closedAt = s.completedAt?.getTime() ?? Number.POSITIVE_INFINITY;
    const [done, carried] = await Promise.all([
      tx.task.findMany({
        where: { tenantId, sprintId: s.id, deletedAt: null, status: 'DONE' },
        select: { storyPoints: true, status: true, completedAt: true, updatedAt: true },
      }),
      this.carriedOverTasks(tx, tenantId, s),
    ]);
    const completed = done.filter(
      (t) => (completionTime(t)?.getTime() ?? Number.POSITIVE_INFINITY) <= closedAt,
    );
    return {
      committedPoints: s.committedPoints ?? 0,
      completedPoints: sumPoints(completed),
      completedTasks: completed.length,
      carriedOver: carried.length,
      carriedOverPoints: sumPoints(carried),
    };
  }

  /** Tasks that were still open when the sprint was completed (found via the activity entries written at completion). */
  private async carriedOverTasks(
    tx: Tx,
    tenantId: string,
    s: { id: string; projectId: string; completedAt: Date | null },
  ) {
    if (!s.completedAt) return [];
    const at = s.completedAt.getTime();
    const moves = await tx.taskActivity.findMany({
      where: {
        tenantId,
        type: 'UPDATED',
        createdAt: { gte: new Date(at - 1000), lte: new Date(at + 60_000) },
        task: { projectId: s.projectId },
        data: { path: ['sprintMove', 'fromId'], equals: s.id },
      },
      select: { taskId: true, data: true },
    });
    const ids = [
      ...new Set(
        moves
          .filter(
            (m) =>
              (m.data as { sprintMove?: { reason?: string } } | null)?.sprintMove?.reason === 'carried_over',
          )
          .map((m) => m.taskId),
      ),
    ];
    if (!ids.length) return [];
    return tx.task.findMany({
      where: { tenantId, id: { in: ids }, deletedAt: null },
      select: { id: true, storyPoints: true },
    });
  }
}
