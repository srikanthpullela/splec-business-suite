import type { Prisma } from '@prisma/client';
import type { MilestoneDto, TaskDto, TaskRef } from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { dateOnly, money } from '../../common/serialize';

export const taskInclude = {
  project: { select: { id: true, code: true, name: true } },
  assignee: { include: memberInclude },
  reporter: { include: memberInclude },
  _count: { select: { subtasks: { where: { deletedAt: null } }, comments: true } },
} satisfies Prisma.TaskInclude;

export type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

export const taskRefSelect = {
  id: true,
  number: true,
  title: true,
  type: true,
  status: true,
  priority: true,
  project: { select: { code: true } },
  assignee: { include: memberInclude },
} satisfies Prisma.TaskSelect;
export type TaskRefRow = Prisma.TaskGetPayload<{ select: typeof taskRefSelect }>;

export const taskKey = (code: string, number: number) => `${code}-${number}`;

export function isOverdue(dueDate: Date | null, done: boolean, today: Date) {
  return !!dueDate && !done && dueDate.getTime() < today.getTime();
}

export function toTaskRef(t: TaskRefRow): TaskRef {
  return {
    id: t.id,
    key: taskKey(t.project.code, t.number),
    title: t.title,
    type: t.type,
    status: t.status,
    priority: t.priority,
    assignee: toMemberRef(t.assignee),
  };
}

export function toTaskDto(t: TaskRow, today: Date): TaskDto {
  return {
    id: t.id,
    key: taskKey(t.project.code, t.number),
    number: t.number,
    projectId: t.projectId,
    project: t.project,
    title: t.title,
    type: t.type,
    status: t.status,
    priority: t.priority,
    severity: t.severity,
    assignee: toMemberRef(t.assignee),
    reporter: toMemberRef(t.reporter),
    parentId: t.parentId,
    epicId: t.epicId,
    milestoneId: t.milestoneId,
    startDate: dateOnly(t.startDate),
    dueDate: dateOnly(t.dueDate),
    estimateHours: money(t.estimateHours),
    actualHours: money(t.actualHours),
    storyPoints: t.storyPoints,
    labels: t.labels,
    position: t.position,
    environment: t.environment,
    completedAt: t.completedAt?.toISOString() ?? null,
    overdue: isOverdue(t.dueDate, t.status === 'DONE', today),
    subtaskCount: t._count.subtasks,
    commentCount: t._count.comments,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export const milestoneInclude = { project: { select: { id: true, code: true, name: true } } } satisfies Prisma.MilestoneInclude;
export type MilestoneRow = Prisma.MilestoneGetPayload<{ include: typeof milestoneInclude }>;

export function toMilestoneDto(m: MilestoneRow, counts: { total: number; done: number } | undefined, today: Date): MilestoneDto {
  return {
    id: m.id,
    projectId: m.projectId,
    project: m.project,
    name: m.name,
    description: m.description,
    dueDate: dateOnly(m.dueDate),
    status: m.status,
    completedAt: m.completedAt?.toISOString() ?? null,
    amount: money(m.amount),
    position: m.position,
    overdue: isOverdue(m.dueDate, m.status === 'COMPLETED', today),
    taskCounts: counts ?? { total: 0, done: 0 },
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}
