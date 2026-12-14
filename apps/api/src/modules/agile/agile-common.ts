import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AgileTaskDto } from '@splec/shared';
import type { AuthContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/db.service';
import type { EventsService } from '../../core/events/events.service';
import { taskInclude, taskKey, toTaskDto } from '../delivery/mappers';
import { DEFAULT_TIMEZONE, isValidTimeZone } from './agile-math';

const POSITION_STEP = 1024;
const TASK_KEY_REGEX = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,9})$/;

export const agileTaskInclude = {
  ...taskInclude,
  sprint: { select: { id: true, name: true, status: true } },
  release: { select: { id: true, name: true, version: true, status: true } },
} satisfies Prisma.TaskInclude;
export type AgileTaskRow = Prisma.TaskGetPayload<{ include: typeof agileTaskInclude }>;

export function toAgileTaskDto(t: AgileTaskRow, today: Date): AgileTaskDto {
  return { ...toTaskDto(t, today), sprint: t.sprint, release: t.release };
}

/** Fields needed to validate and move tasks between sprints / releases. */
export const scopeTaskSelect = {
  id: true,
  number: true,
  title: true,
  type: true,
  status: true,
  position: true,
  projectId: true,
  sprintId: true,
  releaseId: true,
  storyPoints: true,
  assigneeId: true,
  reporterId: true,
  project: { select: { code: true } },
  sprint: { select: { id: true, name: true, status: true } },
  release: { select: { id: true, name: true, status: true } },
} satisfies Prisma.TaskSelect;
export type ScopeTaskRow = Prisma.TaskGetPayload<{ select: typeof scopeTaskSelect }>;

export const pluralize = (n: number, word: string, plural = `${word}s`) => `${n} ${n === 1 ? word : plural}`;

/** "KB-1, KB-2 and 3 more" for error messages. */
export function keyList(tasks: { number: number; project: { code: string } }[], max = 3): string {
  const keys = tasks.slice(0, max).map((t) => taskKey(t.project.code, t.number));
  return tasks.length > max ? `${keys.join(', ')} and ${tasks.length - max} more` : keys.join(', ');
}

export const scopeError = (message: string, code: string, taskIds: string[]) =>
  new BadRequestException({ message, code, details: { taskIds } });

export const badDates = (message: string) => new BadRequestException({ message, code: 'INVALID_DATES' });

/** Title / key / number search (same semantics as the task list). */
export function taskSearch(q: string): Prisma.TaskWhereInput {
  const or: Prisma.TaskWhereInput[] = [{ title: { contains: q, mode: 'insensitive' } }];
  const m = TASK_KEY_REGEX.exec(q);
  if (m) or.push({ number: Number(m[2]), project: { code: m[1]!.toUpperCase() } });
  if (/^\d{1,9}$/.test(q)) or.push({ number: Number(q) });
  return { OR: or };
}

export async function companyTimeZone(tx: Tx, tenantId: string): Promise<string> {
  const tz = (await tx.companyProfile.findFirst({ where: { tenantId }, select: { timezone: true } }))
    ?.timezone;
  return isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;
}

/** Serialises row-level locks for actions that must not race per project (e.g. one active sprint). */
export async function lockProject(tx: Tx, projectId: string) {
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
}

export interface ScopeMove {
  taskId: string;
  kind: 'sprint' | 'release';
  from: { id: string; name: string } | null;
  to: { id: string; name: string } | null;
  reason: 'added' | 'removed' | 'carried_over';
}

/**
 * Task history for sprint / release membership changes. Rendered by the task drawer as
 * "changed sprint from Sprint 3 to Sprint 4"; `sprintMove` / `releaseMove` keep the ids so sprint
 * reports can find the tasks carried over when a sprint was completed.
 */
export async function recordScopeMoves(tx: Tx, auth: AuthContext, moves: ScopeMove[], at = new Date()) {
  if (!moves.length) return;
  const label = (kind: ScopeMove['kind'], ref: ScopeMove['from']) =>
    ref?.name ?? (kind === 'sprint' ? 'Backlog' : null);
  await tx.taskActivity.createMany({
    data: moves.map((m) => ({
      tenantId: auth.tenantId!,
      taskId: m.taskId,
      actorId: auth.membershipId,
      type: 'UPDATED',
      createdAt: at,
      data: {
        changes: { [m.kind]: { from: label(m.kind, m.from), to: label(m.kind, m.to) } },
        [`${m.kind}Move`]: { fromId: m.from?.id ?? null, toId: m.to?.id ?? null, reason: m.reason },
      },
    })),
  });
}

/**
 * Committed work leaves the backlog: BACKLOG tasks move to the bottom of To do (keeping their order),
 * with the same activity entries and `task.status_changed` events as a board move.
 */
export async function promoteBacklogTasks(
  tx: Tx,
  auth: AuthContext,
  events: EventsService,
  tasks: ScopeTaskRow[],
  projectId: string,
) {
  const backlog = tasks.filter((t) => t.status === 'BACKLOG').sort((a, b) => a.position - b.position);
  if (!backlog.length) return 0;
  const tenantId = auth.tenantId!;
  const agg = await tx.task.aggregate({
    where: { tenantId, projectId, status: 'TODO', deletedAt: null },
    _max: { position: true },
  });
  let position = agg._max.position ?? 0;
  for (const t of backlog) {
    position += POSITION_STEP;
    await tx.task.update({ where: { id: t.id }, data: { status: 'TODO', position, completedAt: null } });
  }
  await tx.taskActivity.createMany({
    data: backlog.map((t) => ({
      tenantId,
      taskId: t.id,
      actorId: auth.membershipId,
      type: 'STATUS_CHANGED',
      data: { from: 'BACKLOG', to: 'TODO' },
    })),
  });
  for (const t of backlog) {
    await events.publish(tx, 'task.status_changed', {
      taskId: t.id,
      key: taskKey(t.project.code, t.number),
      title: t.title,
      type: t.type,
      projectId,
      projectCode: t.project.code,
      actorMembershipId: auth.membershipId,
      from: 'BACKLOG',
      to: 'TODO',
      assigneeMembershipId: t.assigneeId,
      reporterMembershipId: t.reporterId,
    });
    await events.publish(tx, 'task.updated', {
      taskId: t.id,
      key: taskKey(t.project.code, t.number),
      title: t.title,
      type: t.type,
      projectId,
      projectCode: t.project.code,
      actorMembershipId: auth.membershipId,
      assigneeMembershipId: t.assigneeId,
      reporterMembershipId: t.reporterId,
      changes: { status: { from: 'BACKLOG', to: 'TODO' } },
    });
  }
  return backlog.length;
}
