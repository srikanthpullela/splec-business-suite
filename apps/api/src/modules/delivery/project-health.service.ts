import { Injectable } from '@nestjs/common';
import type { ProjectStatus } from '@prisma/client';
import { OPEN_TASK_STATUSES, WORKLOAD_OPEN_TASK_LIMIT, type BugSeverity, type ProjectHealthDto, type TaskCounts } from '@splec/shared';
import type { Tx } from '../../core/db/db.service';
import { todayUtc } from './delivery-access';
import { computeProjectHealth } from './project-health';

export interface HealthProjectRow {
  id: string;
  status: ProjectStatus;
  startDate: Date | null;
  dueDate: Date | null;
  createdAt: Date;
  completedAt: Date | null;
  budget: { toString(): string } | null;
}

export interface ProjectMetrics {
  taskCounts: TaskCounts;
  progress: number;
  spent: number;
  milestoneCounts: { total: number; completed: number; overdue: number };
  health: ProjectHealthDto;
}

/** Loads the data behind project health/progress for many projects with a fixed number of grouped queries. */
@Injectable()
export class ProjectHealthService {
  async metrics(tx: Tx, tenantId: string, projects: HealthProjectRow[], now = new Date()): Promise<Map<string, ProjectMetrics>> {
    const out = new Map<string, ProjectMetrics>();
    if (projects.length === 0) return out;
    const ids = projects.map((p) => p.id);
    const today = todayUtc(now);
    const taskBase = { tenantId, projectId: { in: ids }, deletedAt: null };
    const open = { status: { in: OPEN_TASK_STATUSES } };

    const [byStatus, overdue, bugs, milestones, missed, expenses, assignees] = await Promise.all([
      tx.task.groupBy({ by: ['projectId', 'status'], where: taskBase, _count: { _all: true } }),
      tx.task.groupBy({ by: ['projectId'], where: { ...taskBase, ...open, dueDate: { lt: today } }, _count: { _all: true } }),
      tx.task.groupBy({ by: ['projectId', 'severity'], where: { ...taskBase, ...open, type: 'BUG' }, _count: { _all: true } }),
      tx.milestone.groupBy({ by: ['projectId', 'status'], where: { tenantId, projectId: { in: ids } }, _count: { _all: true } }),
      tx.milestone.groupBy({
        by: ['projectId'],
        where: { tenantId, projectId: { in: ids }, status: { not: 'COMPLETED' }, OR: [{ status: 'MISSED' }, { dueDate: { lt: today } }] },
        _count: { _all: true },
      }),
      tx.expense.groupBy({ by: ['projectId'], where: { tenantId, projectId: { in: ids }, status: { in: ['APPROVED', 'PAID'] } }, _sum: { amount: true } }),
      tx.task.groupBy({ by: ['projectId', 'assigneeId'], where: { ...taskBase, ...open, assigneeId: { not: null } }, _count: { _all: true } }),
    ]);

    // Workload is measured across ALL of a member's open tasks in the company, not just this project.
    const assigneeIds = [...new Set(assignees.map((a) => a.assigneeId!))];
    const load = new Map<string, number>();
    if (assigneeIds.length) {
      const totals = await tx.task.groupBy({
        by: ['assigneeId'],
        where: { tenantId, deletedAt: null, ...open, assigneeId: { in: assigneeIds }, project: { deletedAt: null } },
        _count: { _all: true },
      });
      for (const t of totals) load.set(t.assigneeId!, t._count._all);
    }
    const overloadedIds = [...load].filter(([, n]) => n > WORKLOAD_OPEN_TASK_LIMIT).map(([id]) => id);
    const names = new Map<string, string>();
    if (overloadedIds.length) {
      const rows = await tx.membership.findMany({ where: { tenantId, id: { in: overloadedIds } }, select: { id: true, user: { select: { firstName: true, lastName: true } } } });
      for (const r of rows) names.set(r.id, `${r.user.firstName} ${r.user.lastName}`.trim());
    }

    for (const p of projects) {
      const statusRows = byStatus.filter((r) => r.projectId === p.id);
      const total = statusRows.reduce((s, r) => s + r._count._all, 0);
      const done = statusRows.find((r) => r.status === 'DONE')?._count._all ?? 0;
      const overdueOpen = overdue.find((r) => r.projectId === p.id)?._count._all ?? 0;
      const msRows = milestones.filter((r) => r.projectId === p.id);
      const msTotal = msRows.reduce((s, r) => s + r._count._all, 0);
      const msCompleted = msRows.find((r) => r.status === 'COMPLETED')?._count._all ?? 0;
      const msMissed = missed.find((r) => r.projectId === p.id)?._count._all ?? 0;
      const spent = Number(expenses.find((r) => r.projectId === p.id)?._sum.amount ?? 0);
      const openBugs: Partial<Record<BugSeverity | 'UNSPECIFIED', number>> = {};
      for (const b of bugs.filter((r) => r.projectId === p.id)) openBugs[b.severity ?? 'UNSPECIFIED'] = b._count._all;
      const team = assignees.filter((a) => a.projectId === p.id).map((a) => a.assigneeId!);
      const overloaded = team
        .filter((id) => (load.get(id) ?? 0) > WORKLOAD_OPEN_TASK_LIMIT)
        .map((id) => ({ name: names.get(id) ?? 'A team member', openTasks: load.get(id)! }));

      const health = computeProjectHealth(
        {
          status: p.status,
          startDate: p.startDate,
          dueDate: p.dueDate,
          createdAt: p.createdAt,
          completedAt: p.completedAt,
          tasks: { total, done, overdueOpen },
          milestones: { total: msTotal, completed: msCompleted, missed: msMissed },
          budget: p.budget === null ? null : Number(p.budget.toString()),
          spent,
          openBugs,
          workload: { membersWithOpenTasks: team.length, overloaded },
        },
        { now },
      );
      out.set(p.id, {
        taskCounts: { total, done, open: total - done, overdue: overdueOpen },
        progress: p.status === 'COMPLETED' ? 100 : total > 0 ? Math.round((done / total) * 100) : 0,
        spent,
        milestoneCounts: { total: msTotal, completed: msCompleted, overdue: msMissed },
        health,
      });
    }
    return out;
  }
}
