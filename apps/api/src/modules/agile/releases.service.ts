import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  RELEASE_SORT_FIELDS,
  type AgileTaskListDto,
  type CreateReleaseInput,
  type ReleaseActionInput,
  type ReleaseCandidatesQuery,
  type ReleaseDetailDto,
  type ReleaseDto,
  type ReleaseListQuery,
  type ReleaseStatsDto,
  type ScopeTasksInput,
  type UpdateReleaseInput,
} from '@splec/shared';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly, toDate } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { DeliveryAccess, todayUtc } from '../delivery/delivery-access';
import { taskKey, taskRefSelect, toTaskRef } from '../delivery/mappers';
import {
  agileTaskInclude,
  companyTimeZone,
  keyList,
  pluralize,
  recordScopeMoves,
  scopeError,
  scopeTaskSelect,
  taskSearch,
  toAgileTaskDto,
} from './agile-common';
import { dayInZone, points } from './agile-math';
import { generateChangelog } from './changelog';

const releaseInclude = {
  project: { select: { id: true, code: true, name: true } },
} satisfies Prisma.ReleaseInclude;
type ReleaseRow = Prisma.ReleaseGetPayload<{ include: typeof releaseInclude }>;

const EMPTY_STATS: ReleaseStatsDto = {
  totalTasks: 0,
  doneTasks: 0,
  totalPoints: 0,
  donePoints: 0,
  progress: 0,
};
const DETAIL_TASK_CAP = 2000;

function auditView(r: {
  name: string;
  version: string | null;
  description: string | null;
  status: string;
  targetDate: Date | null;
  notes: string | null;
}) {
  return {
    name: r.name,
    version: r.version,
    description: r.description,
    status: r.status,
    targetDate: dateOnly(r.targetDate),
    notes: r.notes,
  };
}

/**
 * Releases (versions): scope, progress, generated changelog and the release action.
 * Reads follow the delivery visibility rules; writes require `releases.manage` and a visible project.
 */
@Injectable()
export class ReleasesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly access: DeliveryAccess,
  ) {}

  // ─────────────────────────── Queries ───────────────────────────

  list(q: ReleaseListQuery) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      if (q.projectId) await this.access.visibleProject(tx, auth, q.projectId);
      const and: Prisma.ReleaseWhereInput[] = [{ tenantId, project: this.access.projectWhere(auth) }];
      if (q.projectId) and.push({ projectId: q.projectId });
      if (q.status?.length) and.push({ status: { in: q.status } });
      if (q.q)
        and.push({
          OR: [
            { name: { contains: q.q, mode: 'insensitive' } },
            { version: { contains: q.q, mode: 'insensitive' } },
          ],
        });
      const where: Prisma.ReleaseWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.release.findMany({
          where,
          include: releaseInclude,
          orderBy: [orderBy(q.sort, RELEASE_SORT_FIELDS, { createdAt: 'desc' }), { id: 'asc' }],
          ...pageArgs(q),
        }),
        tx.release.count({ where }),
      ]);
      const stats = await this.statsFor(tx, tenantId, rows);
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
      await this.visibleRelease(tx, auth, id);
      return this.detail(tx, auth, id);
    });
  }

  /** Tasks of the release's project that could be added: not in this release and not already shipped in another one. */
  candidates(id: string, q: ReleaseCandidatesQuery): Promise<AgileTaskListDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const r = await this.visibleRelease(tx, auth, id);
      const and: Prisma.TaskWhereInput[] = [
        this.access.taskWhere(auth),
        { projectId: r.projectId },
        { OR: [{ releaseId: null }, { release: { status: { not: 'RELEASED' }, id: { not: r.id } } }] },
      ];
      if (q.q) and.push(taskSearch(q.q));
      const where: Prisma.TaskWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.task.findMany({
          where,
          include: agileTaskInclude,
          orderBy: [{ status: 'desc' }, { number: 'desc' }],
          take: q.limit,
        }),
        tx.task.count({ where }),
      ]);
      const today = todayUtc();
      const items = rows.map((t) => toAgileTaskDto(t, today));
      return { items, total, points: items.reduce((n, t) => n + points(t.storyPoints), 0) };
    });
  }

  // ─────────────────────────── Commands ───────────────────────────

  create(input: CreateReleaseInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, input.projectId);
      await this.assertNameFree(tx, tenantId, project.id, input.name);
      const release = await tx.release.create({
        data: {
          tenantId,
          projectId: project.id,
          name: input.name,
          version: input.version ?? null,
          description: input.description ?? null,
          status: input.status,
          targetDate: toDate(input.targetDate) ?? null,
        },
      });
      await this.audit.record(tx, {
        action: 'release.created',
        entityType: 'release',
        entityId: release.id,
        summary: `Created release ${release.name}${release.version ? ` (${release.version})` : ''} in ${project.code}`,
      });
      return this.detail(tx, auth, release.id);
    });
  }

  update(id: string, input: UpdateReleaseInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = await this.visibleRelease(tx, auth, id);
      if (before.status === 'RELEASED') {
        const locked = (['name', 'version', 'targetDate', 'status'] as const).filter((f) => {
          if (input[f] === undefined) return false;
          const current = f === 'targetDate' ? dateOnly(before.targetDate) : before[f];
          return input[f] !== current;
        });
        if (locked.length)
          throw conflict(
            'A released version is locked — only its description and notes can change',
            'RELEASE_RELEASED',
          );
      }
      if (input.name && input.name !== before.name)
        await this.assertNameFree(tx, tenantId, before.projectId, input.name, id);
      const after = await tx.release.update({
        where: { id },
        data: {
          name: input.name,
          version: input.version,
          description: input.description,
          status: before.status === 'RELEASED' ? undefined : input.status,
          targetDate: toDate(input.targetDate),
          notes: input.notes,
        },
        include: releaseInclude,
      });
      const changes = AuditService.diff(auditView(before), auditView(after));
      if (Object.keys(changes).length) {
        if (changes.notes)
          changes.notes = {
            from: before.notes ? '(previous notes)' : null,
            to: after.notes ? '(updated notes)' : null,
          };
        await this.audit.record(tx, {
          action: 'release.updated',
          entityType: 'release',
          entityId: id,
          summary: `Updated release ${after.name} (${after.project.code})`,
          changes: changes as Prisma.InputJsonValue,
        });
      }
      return this.detail(tx, auth, id);
    });
  }

  /** Unreleased versions only; their tasks are unlinked. */
  remove(id: string) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const r = await this.visibleRelease(tx, auth, id);
      if (r.status === 'RELEASED') throw conflict('A released version cannot be deleted', 'RELEASE_RELEASED');
      const tasks = await tx.task.findMany({
        where: { tenantId, releaseId: id },
        select: { id: true, deletedAt: true },
      });
      if (tasks.length) {
        await tx.task.updateMany({ where: { tenantId, releaseId: id }, data: { releaseId: null } });
        await recordScopeMoves(
          tx,
          auth,
          tasks
            .filter((t) => !t.deletedAt)
            .map((t) => ({
              taskId: t.id,
              kind: 'release' as const,
              from: r,
              to: null,
              reason: 'removed' as const,
            })),
        );
      }
      await tx.release.deleteMany({ where: { id, tenantId } });
      await this.audit.record(tx, {
        action: 'release.deleted',
        entityType: 'release',
        entityId: id,
        summary: `Deleted release ${r.name} (${r.project.code})`,
      });
    });
  }

  addTasks(id: string, input: ScopeTasksInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const r = await this.visibleRelease(tx, auth, id);
      this.assertOpen(r);
      const tasks = await tx.task.findMany({
        where: { AND: [{ id: { in: input.taskIds } }, this.access.taskWhere(auth)] },
        select: scopeTaskSelect,
      });
      const found = new Set(tasks.map((t) => t.id));
      const missing = input.taskIds.filter((taskId) => !found.has(taskId));
      if (missing.length)
        throw scopeError(`${pluralize(missing.length, 'task')} could not be found`, 'INVALID_TASK', missing);
      const foreign = tasks.filter((t) => t.projectId !== r.projectId);
      if (foreign.length) {
        throw scopeError(
          `Only ${r.project.code} tasks can be added to ${r.name} (${keyList(foreign)} ${foreign.length === 1 ? 'belongs' : 'belong'} to another project)`,
          'TASK_OTHER_PROJECT',
          foreign.map((t) => t.id),
        );
      }
      const shipped = tasks.filter(
        (t) => t.release && t.release.id !== r.id && t.release.status === 'RELEASED',
      );
      if (shipped.length)
        throw scopeError(
          `${keyList(shipped)} already shipped in another release`,
          'TASK_ALREADY_RELEASED',
          shipped.map((t) => t.id),
        );

      const moving = tasks.filter((t) => t.releaseId !== r.id);
      if (moving.length) {
        await tx.task.updateMany({
          where: { tenantId, id: { in: moving.map((t) => t.id) } },
          data: { releaseId: r.id },
        });
        await recordScopeMoves(
          tx,
          auth,
          moving.map((t) => ({
            taskId: t.id,
            kind: 'release' as const,
            from: t.release,
            to: r,
            reason: 'added' as const,
          })),
        );
        await this.audit.record(tx, {
          action: 'release.tasks_added',
          entityType: 'release',
          entityId: r.id,
          summary: `Added ${pluralize(moving.length, 'task')} to release ${r.name} (${r.project.code})`,
          changes: {
            taskIds: moving.map((t) => t.id),
            keys: moving.map((t) => taskKey(t.project.code, t.number)),
          },
        });
      }
      return this.detail(tx, auth, r.id);
    });
  }

  removeTask(id: string, taskId: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const r = await this.visibleRelease(tx, auth, id);
      if (r.status === 'RELEASED')
        throw conflict('Tasks cannot be removed from a released version', 'RELEASE_RELEASED');
      const task = await tx.task.findFirst({
        where: { AND: [{ id: taskId, releaseId: id }, this.access.taskWhere(auth)] },
        select: { id: true, number: true },
      });
      if (!task) throw notFound('Task');
      await tx.task.update({ where: { id: taskId }, data: { releaseId: null } });
      await recordScopeMoves(tx, auth, [{ taskId, kind: 'release', from: r, to: null, reason: 'removed' }]);
      const key = taskKey(r.project.code, task.number);
      await this.audit.record(tx, {
        action: 'release.task_removed',
        entityType: 'release',
        entityId: id,
        summary: `Removed ${key} from release ${r.name}`,
        changes: { taskId, key },
      });
    });
  }

  /**
   * Marks the version as RELEASED. Notes default to the generated changelog. Unfinished tasks block the
   * release (409 with `details.openTasks`) unless `force` is set; the response lists them in `openTasks`.
   */
  release(id: string, input: ReleaseActionInput): Promise<ReleaseDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const r = await this.visibleRelease(tx, auth, id);
      if (r.status === 'RELEASED')
        throw conflict(`${r.name} has already been released`, 'RELEASE_ALREADY_RELEASED');
      if (r.status === 'CANCELLED')
        throw conflict(`${r.name} is cancelled — reopen it before releasing`, 'RELEASE_CANCELLED');
      const [all, visible] = await Promise.all([
        tx.task.findMany({
          where: { tenantId, releaseId: id, deletedAt: null },
          select: { id: true, status: true },
        }),
        tx.task.findMany({
          where: { AND: [{ releaseId: id }, this.access.taskWhere(auth)] },
          select: taskRefSelect,
          orderBy: { number: 'asc' },
        }),
      ]);
      const openCount = all.filter((t) => t.status !== 'DONE').length;
      const openTasks = visible.filter((t) => t.status !== 'DONE').map(toTaskRef);
      if (openCount && !input.force) {
        throw new ConflictException({
          message: `${pluralize(openCount, 'task')} in ${r.name} ${openCount === 1 ? 'is' : 'are'} not done. Finish or remove ${openCount === 1 ? 'it' : 'them'}, or release anyway.`,
          code: 'RELEASE_HAS_OPEN_TASKS',
          details: { openTaskCount: openCount, openTasks },
        });
      }
      const generated = generateChangelog(
        visible.map((t) => ({
          key: taskKey(t.project.code, t.number),
          title: t.title,
          type: t.type,
          status: t.status,
        })),
      );
      const notes = input.notes || generated || null;
      const releasedAt = new Date();
      await tx.release.update({ where: { id }, data: { status: 'RELEASED', releasedAt, notes } });
      const doneCount = all.length - openCount;
      await this.audit.record(tx, {
        action: 'release.released',
        entityType: 'release',
        entityId: id,
        summary: `Released ${r.name}${r.version ? ` (${r.version})` : ''} in ${r.project.code} with ${pluralize(doneCount, 'completed task')}${openCount ? ` and ${openCount} unfinished` : ''}`,
        changes: {
          taskCount: all.length,
          doneTaskCount: doneCount,
          openTaskCount: openCount,
          forced: openCount > 0,
        },
      });
      await this.events.publish(tx, 'release.released', {
        releaseId: id,
        name: r.name,
        version: r.version,
        projectId: r.projectId,
        projectCode: r.project.code,
        releasedAt: releasedAt.toISOString(),
        taskCount: all.length,
        doneTaskCount: doneCount,
        openTaskCount: openCount,
        actorMembershipId: auth.membershipId,
      });
      return this.detail(tx, auth, id);
    });
  }

  // ─────────────────────────── Internals ───────────────────────────

  private async visibleRelease(tx: Tx, auth: AuthContext, id: string): Promise<ReleaseRow> {
    const r = await tx.release.findFirst({
      where: { id, tenantId: auth.tenantId!, project: this.access.projectWhere(auth) },
      include: releaseInclude,
    });
    return assertFound(r, 'Release');
  }

  private assertOpen(r: ReleaseRow) {
    if (r.status === 'RELEASED')
      throw conflict('Tasks cannot be added to a released version', 'RELEASE_RELEASED');
    if (r.status === 'CANCELLED')
      throw conflict(`${r.name} is cancelled — reopen it to change its scope`, 'RELEASE_CANCELLED');
  }

  private async assertNameFree(tx: Tx, tenantId: string, projectId: string, name: string, exceptId?: string) {
    const clash = await tx.release.findFirst({
      where: {
        tenantId,
        projectId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash)
      throw conflict(`A release named "${name}" already exists in this project`, 'RELEASE_NAME_TAKEN');
  }

  private async today(tx: Tx, tenantId: string) {
    return dayInZone(new Date(), await companyTimeZone(tx, tenantId));
  }

  private async detail(tx: Tx, auth: AuthContext, id: string): Promise<ReleaseDetailDto> {
    const tenantId = auth.tenantId!;
    const r = assertFound(
      await tx.release.findFirst({ where: { id, tenantId }, include: releaseInclude }),
      'Release',
    );
    const visible: Prisma.TaskWhereInput = { AND: [{ releaseId: id }, this.access.taskWhere(auth)] };
    const [rows, visibleCount, stats] = await Promise.all([
      tx.task.findMany({
        where: visible,
        include: agileTaskInclude,
        orderBy: [{ number: 'asc' }],
        take: DETAIL_TASK_CAP,
      }),
      tx.task.count({ where: visible }),
      this.statsFor(tx, tenantId, [r]),
    ]);
    const now = todayUtc();
    const tasks = rows.map((t) => toAgileTaskDto(t, now));
    const releaseStats = stats.get(id) ?? EMPTY_STATS;
    return {
      ...this.toDto(r, releaseStats, await this.today(tx, tenantId)),
      notes: r.notes,
      tasks,
      hiddenTaskCount: Math.max(0, releaseStats.totalTasks - visibleCount),
      changelog: generateChangelog(tasks),
      openTasks: tasks
        .filter((t) => t.status !== 'DONE')
        .map((t) => ({
          id: t.id,
          key: t.key,
          title: t.title,
          type: t.type,
          status: t.status,
          priority: t.priority,
          assignee: t.assignee,
        })),
    };
  }

  private toDto(r: ReleaseRow, stats: ReleaseStatsDto | undefined, today: string): ReleaseDto {
    const targetDate = dateOnly(r.targetDate);
    return {
      id: r.id,
      projectId: r.projectId,
      project: r.project,
      name: r.name,
      version: r.version,
      description: r.description,
      status: r.status,
      targetDate,
      releasedAt: r.releasedAt?.toISOString() ?? null,
      overdue: !!targetDate && targetDate < today && r.status !== 'RELEASED' && r.status !== 'CANCELLED',
      stats: stats ?? { ...EMPTY_STATS },
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private async statsFor(
    tx: Tx,
    tenantId: string,
    releases: ReleaseRow[],
  ): Promise<Map<string, ReleaseStatsDto>> {
    const out = new Map<string, ReleaseStatsDto>();
    if (!releases.length) return out;
    const groups = await tx.task.groupBy({
      by: ['releaseId', 'status'],
      where: { tenantId, releaseId: { in: releases.map((r) => r.id) }, deletedAt: null },
      _count: { _all: true },
      _sum: { storyPoints: true },
    });
    for (const g of groups) {
      if (!g.releaseId) continue;
      const s = out.get(g.releaseId) ?? { ...EMPTY_STATS };
      s.totalTasks += g._count._all;
      s.totalPoints += g._sum.storyPoints ?? 0;
      if (g.status === 'DONE') {
        s.doneTasks += g._count._all;
        s.donePoints += g._sum.storyPoints ?? 0;
      }
      out.set(g.releaseId, s);
    }
    for (const r of releases) {
      const s = out.get(r.id) ?? { ...EMPTY_STATS };
      s.progress = s.totalTasks
        ? Math.round((s.doneTasks / s.totalTasks) * 100)
        : r.status === 'RELEASED'
          ? 100
          : 0;
      out.set(r.id, s);
    }
    return out;
  }
}
