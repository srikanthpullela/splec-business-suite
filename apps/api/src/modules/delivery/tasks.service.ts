import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  OPEN_TASK_STATUSES,
  TASK_SORT_FIELDS,
  TASK_STATUSES,
  type BoardDto,
  type CreateTaskInput,
  type MoveTaskInput,
  type TaskActivityDto,
  type TaskActivityType,
  type TaskBoardQuery,
  type TaskCommentDto,
  type TaskDetailDto,
  type TaskListQuery,
  type TaskStatus,
  type UpdateTaskInput,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money, toDate } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { attachmentListSelect, attachmentOrder, linkPendingAttachments, toAttachmentDto } from '../attachments/attachment-links';
import { DeliveryAccess, badRef, todayUtc } from './delivery-access';
import { taskInclude, taskKey, taskRefSelect, toTaskDto, toTaskRef, type TaskRow } from './mappers';

const POSITION_STEP = 1024;
const BOARD_COLUMN_CAP = 300;
const TASK_KEY_REGEX = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,9})$/;
/** Long text fields are recorded as "changed" in the activity log without their full contents. */
const TEXT_FIELDS = new Set(['description', 'reproSteps']);

const detailInclude = {
  ...taskInclude,
  parent: { select: taskRefSelect },
  epic: { select: taskRefSelect },
  milestone: { select: { id: true, name: true, dueDate: true, status: true } },
} satisfies Prisma.TaskInclude;
type DetailRow = Prisma.TaskGetPayload<{ include: typeof detailInclude }>;

/** Comparable view of the editable fields of a task (ids resolved to labels for the activity log). */
function activityView(t: DetailRow) {
  return {
    title: t.title,
    description: t.description,
    type: t.type,
    priority: t.priority,
    severity: t.severity,
    reporter: t.reporter ? `${t.reporter.user.firstName} ${t.reporter.user.lastName}`.trim() : null,
    parent: t.parent ? taskKey(t.parent.project.code, t.parent.number) : null,
    epic: t.epic ? taskKey(t.epic.project.code, t.epic.number) : null,
    milestone: t.milestone?.name ?? null,
    startDate: dateOnly(t.startDate),
    dueDate: dateOnly(t.dueDate),
    estimateHours: money(t.estimateHours),
    actualHours: money(t.actualHours),
    storyPoints: t.storyPoints,
    labels: t.labels,
    reproSteps: t.reproSteps,
    environment: t.environment,
  };
}

@Injectable()
export class TasksService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly access: DeliveryAccess,
  ) {}

  // ─────────────────────────── Queries ───────────────────────────

  list(q: TaskListQuery) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const where = this.filterWhere(auth, q);
      const [rows, total] = await Promise.all([
        tx.task.findMany({ where, include: taskInclude, orderBy: [orderBy(q.sort, TASK_SORT_FIELDS, { createdAt: 'desc' }), { id: 'asc' }], ...pageArgs(q) }),
        tx.task.count({ where }),
      ]);
      const today = todayUtc();
      return paginated(rows.map((r) => toTaskDto(r, today)), total, q);
    });
  }

  board(q: TaskBoardQuery): Promise<BoardDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      if (q.projectId) await this.access.visibleProject(tx, auth, q.projectId);
      const statuses = q.status?.length ? TASK_STATUSES.filter((s) => q.status!.includes(s)) : [...TASK_STATUSES];
      const where = this.filterWhere(auth, { ...q, status: undefined });
      const counts = await tx.task.groupBy({ by: ['status'], where, _count: { _all: true } });
      const today = todayUtc();
      const columns = [];
      for (const status of statuses) {
        const rows = await tx.task.findMany({
          where: { AND: [where, { status }] },
          include: taskInclude,
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          take: BOARD_COLUMN_CAP,
        });
        columns.push({ status, tasks: rows.map((r) => toTaskDto(r, today)), total: counts.find((c) => c.status === status)?._count._all ?? 0 });
      }
      return { columns, truncated: columns.some((c) => c.total > c.tasks.length) };
    });
  }

  get(id: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.visibleTask(tx, auth, id);
      return this.detail(tx, auth, id);
    });
  }

  // ─────────────────────────── Commands ───────────────────────────

  create(input: CreateTaskInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const me = auth.membershipId!;
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, input.projectId);
      await this.validateRefs(tx, auth, project.id, input, null);
      let sprint: { id: string; name: string; status: string } | null = null;
      if (input.sprintId) {
        if (!auth.permissions.has('sprints.manage')) throw forbidden();
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${project.id}::uuid FOR UPDATE`;
        sprint = await tx.sprint.findFirst({ where: { id: input.sprintId, tenantId, projectId: project.id }, select: { id: true, name: true, status: true } });
        if (!sprint) throw badRef('Sprint must belong to the same project');
        if (sprint.status === 'COMPLETED') throw conflict('Tasks cannot be added to a completed sprint', 'SPRINT_COMPLETED');
        if (input.status === 'DONE') throw conflict('Completed tasks cannot be added to a sprint', 'TASK_DONE');
      }
      const reporterId = input.reporterId ?? me;
      const status = sprint?.status === 'ACTIVE' && input.status === 'BACKLOG' ? 'TODO' : input.status;
      const { taskSequence: number } = await tx.project.update({ where: { id: project.id }, data: { taskSequence: { increment: 1 } }, select: { taskSequence: true } });
      const position = await this.endOfColumn(tx, tenantId, project.id, status);
      const task = await tx.task.create({
        data: {
          tenantId,
          projectId: project.id,
          number,
          title: input.title,
          description: input.description ?? null,
          type: input.type,
          status,
          priority: input.priority,
          severity: input.severity ?? (input.type === 'BUG' ? 'MAJOR' : null),
          assigneeId: input.assigneeId ?? null,
          reporterId,
          parentId: input.parentId ?? null,
          epicId: input.epicId ?? null,
          milestoneId: input.milestoneId ?? null,
          sprintId: sprint?.id ?? null,
          startDate: toDate(input.startDate),
          dueDate: toDate(input.dueDate),
          estimateHours: input.estimateHours ?? null,
          actualHours: input.actualHours ?? null,
          storyPoints: input.storyPoints ?? null,
          labels: input.labels,
          position,
          reproSteps: input.reproSteps ?? null,
          environment: input.environment ?? null,
          completedAt: input.status === 'DONE' ? new Date() : null,
        },
      });
      if (task.assigneeId) await this.access.ensureProjectMember(tx, tenantId, project, task.assigneeId);
      await linkPendingAttachments(tx, auth, input.attachmentIds, { taskId: task.id });
      const key = taskKey(project.code, number);
      await this.activity(tx, auth, task.id, 'CREATED', { key, status: task.status });
      if (sprint) await this.activity(tx, auth, task.id, 'UPDATED', {
        changes: { sprint: { from: 'Backlog', to: sprint.name } },
        sprintMove: { fromId: null, toId: sprint.id, reason: 'added' },
      });
      const base = { taskId: task.id, key, title: task.title, type: task.type, projectId: project.id, projectCode: project.code, actorMembershipId: me };
      await this.events.publish(tx, 'task.created', { ...base, status: task.status, priority: task.priority, assigneeMembershipId: task.assigneeId, reporterMembershipId: reporterId, sprintId: sprint?.id ?? null });
      if (task.assigneeId) await this.events.publish(tx, 'task.assigned', { ...base, assigneeMembershipId: task.assigneeId, previousAssigneeMembershipId: null });
      if (task.status === 'DONE') await this.events.publish(tx, 'task.completed', { ...base, assigneeMembershipId: task.assigneeId });
      return this.detail(tx, auth, task.id);
    });
  }

  update(id: string, input: UpdateTaskInput) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const before = await this.loadDetail(tx, auth, id);
      await this.validateRefs(tx, auth, before.projectId, input, before);
      const data: Prisma.TaskUncheckedUpdateInput = {
        title: input.title,
        description: input.description,
        type: input.type,
        priority: input.priority,
        severity: input.severity,
        assigneeId: input.assigneeId,
        reporterId: input.reporterId,
        parentId: input.parentId,
        epicId: input.epicId,
        milestoneId: input.milestoneId,
        startDate: toDate(input.startDate),
        dueDate: toDate(input.dueDate),
        estimateHours: input.estimateHours,
        actualHours: input.actualHours,
        storyPoints: input.storyPoints,
        labels: input.labels,
        reproSteps: input.reproSteps,
        environment: input.environment,
      };
      if (input.status !== undefined && input.status !== before.status) {
        Object.assign(data, await this.statusChange(tx, auth.tenantId!, before.projectId, input.status));
      }
      await tx.task.update({ where: { id }, data });
      const after = await this.loadDetail(tx, auth, id);
      await this.recordChanges(tx, auth, before, after);
      return this.detail(tx, auth, id);
    });
  }

  remove(id: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const task = await this.visibleTask(tx, auth, id);
      const now = new Date();
      await tx.task.update({ where: { id }, data: { deletedAt: now } });
      const sub = await tx.task.updateMany({ where: { tenantId: auth.tenantId!, parentId: id, deletedAt: null }, data: { deletedAt: now } });
      // Deleted tickets cannot be restored, so their files stop taking up the company's storage.
      await tx.attachment.deleteMany({ where: { tenantId: auth.tenantId!, task: { OR: [{ id }, { parentId: id }] } } });
      await this.audit.record(tx, {
        action: 'task.deleted',
        entityType: 'task',
        entityId: id,
        summary: `Deleted ${taskKey(task.project.code, task.number)} · ${task.title}${sub.count ? ` (and ${sub.count} subtasks)` : ''}`,
      });
    });
  }

  move(id: string, input: MoveTaskInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = await this.loadDetail(tx, auth, id);
      if (input.afterId === id || input.beforeId === id) throw badRef('A task cannot be positioned relative to itself');
      const position = await this.positionBetween(tx, auth, before.projectId, input.status, id, input.afterId ?? null, input.beforeId ?? null);
      const data: Prisma.TaskUncheckedUpdateInput = { position };
      if (input.status !== before.status) {
        const change = await this.statusChange(tx, tenantId, before.projectId, input.status);
        Object.assign(data, { status: change.status, completedAt: change.completedAt });
      }
      await tx.task.update({ where: { id }, data });
      if (input.status !== before.status) {
        const after = await this.loadDetail(tx, auth, id);
        await this.recordChanges(tx, auth, before, after);
      }
      const row = assertFound(await tx.task.findUnique({ where: { id }, include: taskInclude }), 'Task');
      return toTaskDto(row, todayUtc());
    });
  }

  // ─────────────────────────── Comments & activity ───────────────────────────

  listComments(taskId: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.visibleTask(tx, auth, taskId);
      const rows = await tx.taskComment.findMany({
        where: { tenantId: auth.tenantId!, taskId },
        include: { author: { include: memberInclude } },
        orderBy: { createdAt: 'asc' },
        take: 1000,
      });
      return rows.map((c) => this.toCommentDto(auth, c));
    });
  }

  addComment(taskId: string, body: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const task = await this.visibleTask(tx, auth, taskId);
      const c = await tx.taskComment.create({
        data: { tenantId: auth.tenantId!, taskId, authorId: auth.membershipId, body },
        include: { author: { include: memberInclude } },
      });
      const key = taskKey(task.project.code, task.number);
      await this.activity(tx, auth, taskId, 'COMMENTED', { commentId: c.id, excerpt: body.slice(0, 140) });
      await this.events.publish(tx, 'task.commented', {
        taskId,
        key,
        title: task.title,
        projectId: task.projectId,
        commentId: c.id,
        excerpt: body.slice(0, 280),
        assigneeMembershipId: task.assigneeId,
        reporterMembershipId: task.reporterId,
        actorMembershipId: auth.membershipId,
      });
      return this.toCommentDto(auth, c);
    });
  }

  updateComment(id: string, body: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const c = await this.ownComment(tx, auth, id);
      const updated = await tx.taskComment.update({ where: { id: c.id }, data: { body, editedAt: new Date() }, include: { author: { include: memberInclude } } });
      return this.toCommentDto(auth, updated);
    });
  }

  removeComment(id: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const c = await this.ownComment(tx, auth, id);
      await tx.taskComment.delete({ where: { id: c.id } });
    });
  }

  listActivity(taskId: string): Promise<TaskActivityDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.visibleTask(tx, auth, taskId);
      const rows = await tx.taskActivity.findMany({
        where: { tenantId: auth.tenantId!, taskId },
        include: { actor: { include: memberInclude } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 500,
      });
      return rows.map((a) => ({
        id: a.id,
        taskId: a.taskId,
        type: a.type as TaskActivityType,
        data: (a.data as Record<string, unknown> | null) ?? null,
        actor: toMemberRef(a.actor),
        createdAt: a.createdAt.toISOString(),
      }));
    });
  }

  // ─────────────────────────── Dependencies ───────────────────────────

  addDependency(taskId: string, dependsOnTaskId: string) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.visibleTask(tx, auth, taskId);
      if (taskId === dependsOnTaskId) throw badRef('A task cannot depend on itself', 'INVALID_DEPENDENCY');
      const target = await tx.task.findFirst({ where: { id: dependsOnTaskId, tenantId, deletedAt: null, project: { deletedAt: null } }, select: { id: true, number: true, project: { select: { code: true } } } });
      if (!target) throw badRef('The task it depends on was not found', 'INVALID_DEPENDENCY');
      if (await tx.taskDependency.findUnique({ where: { taskId_dependsOnTaskId: { taskId, dependsOnTaskId } } })) throw conflict('This dependency already exists', 'DEPENDENCY_EXISTS');
      if (await this.reaches(tx, tenantId, dependsOnTaskId, taskId)) throw badRef('This dependency would create a circular chain', 'CIRCULAR_DEPENDENCY');
      await tx.taskDependency.create({ data: { tenantId, taskId, dependsOnTaskId } });
      await this.activity(tx, auth, taskId, 'DEPENDENCY_ADDED', { taskId: dependsOnTaskId, key: taskKey(target.project.code, target.number) });
      return this.detail(tx, auth, taskId);
    });
  }

  removeDependency(taskId: string, dependsOnTaskId: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.visibleTask(tx, auth, taskId);
      const dep = await tx.taskDependency.findFirst({
        where: { tenantId: auth.tenantId!, taskId, dependsOnTaskId },
        include: { dependsOn: { select: { number: true, project: { select: { code: true } } } } },
      });
      if (!dep) throw notFound('Dependency');
      await tx.taskDependency.delete({ where: { id: dep.id } });
      await this.activity(tx, auth, taskId, 'DEPENDENCY_REMOVED', { taskId: dependsOnTaskId, key: taskKey(dep.dependsOn.project.code, dep.dependsOn.number) });
    });
  }

  // ─────────────────────────── Internals ───────────────────────────

  private filterWhere(auth: AuthContext, q: Partial<TaskListQuery>): Prisma.TaskWhereInput {
    const me = auth.membershipId!;
    const and: Prisma.TaskWhereInput[] = [this.access.taskWhere(auth)];
    if (q.projectId) and.push({ projectId: q.projectId });
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.type?.length) and.push({ type: { in: q.type } });
    if (q.priority?.length) and.push({ priority: { in: q.priority } });
    if (q.severity?.length) and.push({ severity: { in: q.severity } });
    if (q.assigneeId) and.push({ assigneeId: q.assigneeId === 'me' ? me : q.assigneeId === 'unassigned' ? null : q.assigneeId });
    if (q.reporterId) and.push({ reporterId: q.reporterId === 'me' ? me : q.reporterId });
    if (q.dueBefore) and.push({ dueDate: { lte: toDate(q.dueBefore)! } });
    if (q.overdue === true) and.push({ status: { in: OPEN_TASK_STATUSES }, dueDate: { lt: todayUtc() } });
    if (q.parentId) and.push({ parentId: q.parentId === 'none' ? null : q.parentId });
    if (q.milestoneId) and.push({ milestoneId: q.milestoneId });
    if (q.epicId) and.push({ epicId: q.epicId });
    if (q.label) and.push({ labels: { has: q.label } });
    if (q.q) {
      const m = TASK_KEY_REGEX.exec(q.q);
      const or: Prisma.TaskWhereInput[] = [{ title: { contains: q.q, mode: 'insensitive' } }];
      if (m) or.push({ number: Number(m[2]), project: { code: m[1]!.toUpperCase() } });
      if (/^\d{1,9}$/.test(q.q)) or.push({ number: Number(q.q) });
      and.push({ OR: or });
    }
    return { AND: and };
  }

  private async visibleTask(tx: Tx, auth: AuthContext, id: string) {
    const task = await tx.task.findFirst({ where: { AND: [{ id }, this.access.taskWhere(auth)] }, include: { project: { select: { id: true, code: true, managerId: true } } } });
    return assertFound(task, 'Task');
  }

  private async loadDetail(tx: Tx, auth: AuthContext, id: string): Promise<DetailRow> {
    const t = await tx.task.findFirst({ where: { AND: [{ id }, this.access.taskWhere(auth)] }, include: detailInclude });
    return assertFound(t, 'Task');
  }

  private async detail(tx: Tx, auth: AuthContext, id: string): Promise<TaskDetailDto> {
    const t = await tx.task.findFirst({ where: { id, tenantId: auth.tenantId!, deletedAt: null }, include: detailInclude });
    if (!t) throw notFound('Task');
    const live = { deletedAt: null, project: { deletedAt: null } } satisfies Prisma.TaskWhereInput;
    const [subtasks, dependsOn, blocks, attachments] = await Promise.all([
      tx.task.findMany({ where: { tenantId: auth.tenantId!, parentId: id, deletedAt: null }, select: taskRefSelect, orderBy: [{ number: 'asc' }] }),
      tx.taskDependency.findMany({ where: { tenantId: auth.tenantId!, taskId: id, dependsOn: live }, select: { dependsOn: { select: taskRefSelect } }, orderBy: { createdAt: 'asc' } }),
      tx.taskDependency.findMany({ where: { tenantId: auth.tenantId!, dependsOnTaskId: id, task: live }, select: { task: { select: taskRefSelect } }, orderBy: { createdAt: 'asc' } }),
      tx.attachment.findMany({ where: { tenantId: auth.tenantId!, taskId: id }, select: attachmentListSelect, orderBy: attachmentOrder }),
    ]);
    return {
      ...toTaskDto(t, todayUtc()),
      description: t.description,
      reproSteps: t.reproSteps,
      parent: t.parent ? toTaskRef(t.parent) : null,
      epic: t.epic ? toTaskRef(t.epic) : null,
      milestone: t.milestone ? { id: t.milestone.id, name: t.milestone.name, dueDate: dateOnly(t.milestone.dueDate), status: t.milestone.status } : null,
      subtasks: subtasks.map(toTaskRef),
      dependsOn: dependsOn.map((d) => toTaskRef(d.dependsOn)),
      blocks: blocks.map((d) => toTaskRef(d.task)),
      attachments: attachments.map((a) => toAttachmentDto(auth, a, { manage: auth.permissions.has('tasks.update') })),
    };
  }

  /** Validates every foreign id against the tenant (and the task's project) inside the transaction. */
  private async validateRefs(tx: Tx, auth: AuthContext, projectId: string, input: Partial<CreateTaskInput>, self: DetailRow | null) {
    const tenantId = auth.tenantId!;
    if (input.assigneeId && input.assigneeId !== self?.assigneeId) await this.access.activeMember(tx, tenantId, input.assigneeId, 'Assignee');
    if (input.reporterId && input.reporterId !== self?.reporterId) await this.access.activeMember(tx, tenantId, input.reporterId, 'Reporter');
    if (input.parentId) {
      if (self && input.parentId === self.id) throw badRef('A task cannot be its own parent');
      const parent = await tx.task.findFirst({ where: { id: input.parentId, tenantId, projectId, deletedAt: null }, select: { id: true } });
      if (!parent) throw badRef('Parent task must belong to the same project');
      if (self) {
        // Walk up the parent chain to prevent cycles (A → B → A).
        let cursor: string | null = input.parentId;
        for (let depth = 0; cursor && depth < 50; depth++) {
          if (cursor === self.id) throw badRef('This would make the task a subtask of its own subtask');
          const next: { parentId: string | null } | null = await tx.task.findFirst({ where: { id: cursor, tenantId }, select: { parentId: true } });
          cursor = next?.parentId ?? null;
        }
      }
    }
    if (input.epicId) {
      if (self && input.epicId === self.id) throw badRef('A task cannot be its own epic');
      const epic = await tx.task.findFirst({ where: { id: input.epicId, tenantId, projectId, deletedAt: null }, select: { type: true } });
      if (!epic) throw badRef('Epic must belong to the same project');
      if (epic.type !== 'EPIC') throw badRef('The linked task is not an epic');
    }
    if (input.milestoneId) {
      const ms = await tx.milestone.findFirst({ where: { id: input.milestoneId, tenantId, projectId }, select: { id: true } });
      if (!ms) throw badRef('Milestone must belong to the same project');
    }
  }

  private async statusChange(tx: Tx, tenantId: string, projectId: string, status: TaskStatus) {
    return { status, completedAt: status === 'DONE' ? new Date() : null, position: await this.endOfColumn(tx, tenantId, projectId, status) };
  }

  private async endOfColumn(tx: Tx, tenantId: string, projectId: string, status: TaskStatus) {
    const agg = await tx.task.aggregate({ where: { tenantId, projectId, status, deletedAt: null }, _max: { position: true } });
    return (agg._max.position ?? 0) + POSITION_STEP;
  }

  /**
   * Fractional position between the neighbours `afterId` (card above) and `beforeId` (card below).
   * Missing neighbours are looked up in the column; the column is renumbered when gaps get too small.
   */
  private async positionBetween(tx: Tx, auth: AuthContext, projectId: string, status: TaskStatus, selfId: string, afterId: string | null, beforeId: string | null, rebalanced = false): Promise<number> {
    const tenantId = auth.tenantId!;
    const neighbour = async (nid: string) => {
      const n = await tx.task.findFirst({ where: { AND: [{ id: nid }, this.access.taskWhere(auth)] }, select: { position: true, projectId: true } });
      if (!n) throw badRef('Neighbouring task not found', 'INVALID_POSITION');
      return n;
    };
    const column = (pid: string) => ({ tenantId, projectId: pid, status, deletedAt: null, id: { not: selfId } });
    const after = afterId ? await neighbour(afterId) : null;
    const before = beforeId ? await neighbour(beforeId) : null;
    let lo: number | null = after?.position ?? null;
    let hi: number | null = before?.position ?? null;
    if (after && !before) {
      const next = await tx.task.findFirst({ where: { ...column(after.projectId), position: { gt: after.position } }, orderBy: { position: 'asc' }, select: { position: true } });
      hi = next?.position ?? null;
    } else if (before && !after) {
      const prev = await tx.task.findFirst({ where: { ...column(before.projectId), position: { lt: before.position } }, orderBy: { position: 'desc' }, select: { position: true } });
      lo = prev?.position ?? null;
    }
    if (lo === null && hi === null) return this.endOfColumn(tx, tenantId, projectId, status);
    if (lo === null) return hi! - POSITION_STEP;
    if (hi === null) return lo + POSITION_STEP;
    if (hi < lo) [lo, hi] = [hi, lo];
    if (hi - lo > 1e-6 || rebalanced) return (lo + hi) / 2;
    await this.rebalance(tx, tenantId, after?.projectId ?? before!.projectId, status);
    return this.positionBetween(tx, auth, projectId, status, selfId, afterId, beforeId, true);
  }

  private async rebalance(tx: Tx, tenantId: string, projectId: string, status: TaskStatus) {
    const rows = await tx.task.findMany({ where: { tenantId, projectId, status, deletedAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
    for (const [i, r] of rows.entries()) await tx.task.update({ where: { id: r.id }, data: { position: (i + 1) * POSITION_STEP } });
  }

  /** True if `from` (transitively) depends on `to`. */
  private async reaches(tx: Tx, tenantId: string, from: string, to: string) {
    const seen = new Set<string>([from]);
    let frontier = [from];
    while (frontier.length && seen.size < 2000) {
      const edges = await tx.taskDependency.findMany({ where: { tenantId, taskId: { in: frontier } }, select: { dependsOnTaskId: true } });
      frontier = [];
      for (const e of edges) {
        if (e.dependsOnTaskId === to) return true;
        if (!seen.has(e.dependsOnTaskId)) {
          seen.add(e.dependsOnTaskId);
          frontier.push(e.dependsOnTaskId);
        }
      }
    }
    return false;
  }

  /** Writes activity entries and publishes events for the difference between two snapshots of a task. */
  private async recordChanges(tx: Tx, auth: AuthContext, before: DetailRow, after: DetailRow) {
    const key = taskKey(after.project.code, after.number);
    const base = { taskId: after.id, key, title: after.title, type: after.type, projectId: after.projectId, projectCode: after.project.code, actorMembershipId: auth.membershipId };
    // Everything that changed in this mutation, published once as `task.updated` (e.g. for the ticket email).
    const changes: Record<string, unknown> = {};
    if (before.status !== after.status) {
      changes.status = { from: before.status, to: after.status };
      await this.activity(tx, auth, after.id, 'STATUS_CHANGED', { from: before.status, to: after.status });
      await this.events.publish(tx, 'task.status_changed', { ...base, from: before.status, to: after.status, assigneeMembershipId: after.assigneeId, reporterMembershipId: after.reporterId });
      if (after.status === 'DONE') await this.events.publish(tx, 'task.completed', { ...base, assigneeMembershipId: after.assigneeId, reporterMembershipId: after.reporterId });
    }
    if (before.assigneeId !== after.assigneeId) {
      const fromName = toMemberRef(before.assignee)?.name ?? null;
      const toName = toMemberRef(after.assignee)?.name ?? null;
      changes.assignee = { from: fromName, to: toName };
      await this.activity(tx, auth, after.id, 'ASSIGNED', { from: before.assigneeId, to: after.assigneeId, fromName, toName });
      if (after.assigneeId) {
        const project = await tx.project.findUnique({ where: { id: after.projectId }, select: { id: true, managerId: true } });
        if (project) await this.access.ensureProjectMember(tx, auth.tenantId!, project, after.assigneeId);
        await this.events.publish(tx, 'task.assigned', { ...base, assigneeMembershipId: after.assigneeId, previousAssigneeMembershipId: before.assigneeId });
      }
    }
    const diff = AuditService.diff(activityView(before), activityView(after));
    if (Object.keys(diff).length) {
      const fields: Record<string, unknown> = {};
      for (const [field, change] of Object.entries(diff)) fields[field] = TEXT_FIELDS.has(field) ? { changed: true } : change;
      await this.activity(tx, auth, after.id, 'UPDATED', { changes: fields });
      Object.assign(changes, fields);
    }
    if (Object.keys(changes).length) {
      await this.events.publish(tx, 'task.updated', { ...base, assigneeMembershipId: after.assigneeId, reporterMembershipId: after.reporterId, changes: changes as Prisma.InputJsonObject });
    }
  }

  private async activity(tx: Tx, auth: AuthContext, taskId: string, type: TaskActivityType, data: Record<string, unknown>) {
    await tx.taskActivity.create({ data: { tenantId: auth.tenantId!, taskId, actorId: auth.membershipId, type, data: data as Prisma.InputJsonObject } });
  }

  private async ownComment(tx: Tx, auth: AuthContext, id: string) {
    const c = await tx.taskComment.findFirst({ where: { id, tenantId: auth.tenantId!, task: this.access.taskWhere(auth) }, select: { id: true, authorId: true } });
    if (!c) throw notFound('Comment');
    if (c.authorId !== auth.membershipId) throw forbidden('You can only edit or delete your own comments');
    return c;
  }

  private toCommentDto(auth: AuthContext, c: Prisma.TaskCommentGetPayload<{ include: { author: { include: typeof memberInclude } } }>): TaskCommentDto {
    return {
      id: c.id,
      taskId: c.taskId,
      body: c.body,
      author: toMemberRef(c.author),
      editedAt: c.editedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      isMine: c.authorId === auth.membershipId,
    };
  }
}

