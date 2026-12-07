import {
  DEFAULT_HEALTH_WEIGHTS,
  WORKLOAD_OPEN_TASK_LIMIT,
  type BugSeverity,
  type HealthIndicatorDto,
  type HealthIndicatorKey,
  type HealthIndicatorStatus,
  type ProjectHealthDto,
  type ProjectHealthStatus,
  type ProjectStatus,
} from '@splec/shared';

export interface ProjectHealthInput {
  status: ProjectStatus;
  startDate: Date | null;
  dueDate: Date | null;
  createdAt: Date;
  completedAt: Date | null;
  tasks: { total: number; done: number; overdueOpen: number };
  milestones: { total: number; completed: number; missed: number };
  budget: number | null;
  spent: number;
  openBugs: Partial<Record<BugSeverity | 'UNSPECIFIED', number>>;
  workload: { membersWithOpenTasks: number; overloaded: { name: string; openTasks: number }[] };
}

export interface HealthOptions {
  now?: Date;
  weights?: Partial<Record<HealthIndicatorKey, number>>;
}

/** Penalty points per open bug by severity. */
export const BUG_SEVERITY_PENALTY: Record<BugSeverity | 'UNSPECIFIED', number> = {
  BLOCKER: 25,
  CRITICAL: 15,
  MAJOR: 8,
  MINOR: 3,
  TRIVIAL: 1,
  UNSPECIFIED: 5,
};

const DAY = 86_400_000;
const clamp = (n: number, min = 0, max = 100) => Math.min(max, Math.max(min, n));
const round = (n: number) => Math.round(n);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const fmtAmount = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

function indicatorStatus(score: number | null): HealthIndicatorStatus {
  if (score === null) return 'na';
  if (score >= 75) return 'good';
  if (score >= 45) return 'warning';
  return 'critical';
}

function startOfUtcDay(d: Date) {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Explainable project health score (0–100).
 *
 * Each indicator yields a 0–100 sub-score (or `null` when not applicable). The overall score is the
 * weighted mean of applicable indicators (weights renormalised). ≥75 healthy, ≥50 at risk, else critical;
 * a critical indicator with weight ≥15 caps the status at "at risk".
 */
export function computeProjectHealth(input: ProjectHealthInput, opts: HealthOptions = {}): ProjectHealthDto {
  const now = opts.now ?? new Date();
  const weights = { ...DEFAULT_HEALTH_WEIGHTS, ...opts.weights };
  const warnings: string[] = [];
  const indicators: HealthIndicatorDto[] = [];
  const closed = input.status === 'COMPLETED' || input.status === 'CANCELLED';
  const today = startOfUtcDay(now);

  const add = (key: HealthIndicatorKey, label: string, value: number | null, score: number | null, detail: string) => {
    const s = score === null ? null : round(clamp(score));
    indicators.push({ key, label, value, score: s, weight: weights[key], status: indicatorStatus(s), detail });
  };

  // Timeline: % of time elapsed between start (or creation) and due date.
  const start = input.startDate ?? input.createdAt;
  let elapsedPct: number | null = null;
  if (input.dueDate && input.dueDate.getTime() > start.getTime()) {
    elapsedPct = round(clamp(((now.getTime() - start.getTime()) / (input.dueDate.getTime() - start.getTime())) * 100));
  }

  // 1. Task completion vs time elapsed
  const { total, done, overdueOpen } = input.tasks;
  const open = Math.max(0, total - done);
  const donePct = total > 0 ? round((done / total) * 100) : null;
  if (donePct === null) {
    add('task_completion', 'Task completion', null, null, 'No tasks yet');
  } else if (input.status === 'COMPLETED') {
    add('task_completion', 'Task completion', donePct, donePct, `${done} of ${total} tasks done (${donePct}%)`);
    if (open > 0) warnings.push(`Project is marked completed but ${plural(open, 'task')} still open`);
  } else if (elapsedPct !== null) {
    const gap = elapsedPct - donePct;
    add('task_completion', 'Task completion', donePct, 100 - Math.max(0, gap - 10) * 2, `${done} of ${total} tasks done (${donePct}%) · ${elapsedPct}% of timeline elapsed`);
    if (gap > 25 && !closed) warnings.push(`Work is behind schedule: ${donePct}% done with ${elapsedPct}% of the timeline elapsed`);
  } else {
    add('task_completion', 'Task completion', donePct, 75 + donePct * 0.25, `${done} of ${total} tasks done (${donePct}%) · no due date set`);
  }

  // 2. Milestones
  const ms = input.milestones;
  if (ms.total === 0) {
    add('milestones', 'Milestones', null, null, 'No milestones defined');
  } else {
    const pct = round((ms.completed / ms.total) * 100);
    add('milestones', 'Milestones', pct, 100 - (ms.missed / ms.total) * 120, `${ms.completed} of ${ms.total} completed${ms.missed ? ` · ${ms.missed} missed/overdue` : ''}`);
    if (ms.missed > 0) warnings.push(`${plural(ms.missed, 'milestone')} missed or overdue`);
  }

  // 3. Deadline adherence
  {
    const dueDay = input.dueDate ? startOfUtcDay(input.dueDate) : null;
    const daysPast = dueDay !== null && !closed && today > dueDay ? Math.round((today - dueDay) / DAY) : 0;
    const ratio = open > 0 ? overdueOpen / open : 0;
    let score = 100 - Math.min(70, ratio * 120);
    const parts: string[] = [];
    parts.push(overdueOpen > 0 ? `${plural(overdueOpen, 'open task')} overdue (${round(ratio * 100)}% of open work)` : 'No overdue tasks');
    if (daysPast > 0) {
      score -= 40;
      parts.push(`project ${plural(daysPast, 'day')} past due date`);
      warnings.push(`Project is ${plural(daysPast, 'day')} past its due date`);
    }
    if (input.status === 'COMPLETED' && input.completedAt && dueDay !== null && startOfUtcDay(input.completedAt) > dueDay) {
      const late = Math.round((startOfUtcDay(input.completedAt) - dueDay) / DAY);
      score = Math.min(score, 70);
      parts.push(`completed ${plural(late, 'day')} late`);
    }
    if (overdueOpen > 0) warnings.push(`${plural(overdueOpen, 'open task')} past due`);
    add('deadline_adherence', 'Deadline adherence', overdueOpen, score, parts.join(' · '));
  }

  // 4. Budget consumption
  if (input.budget === null || input.budget <= 0) {
    add('budget', 'Budget', null, null, 'No budget set');
  } else {
    const used = (input.spent / input.budget) * 100;
    let score = used <= 80 ? 100 : used <= 100 ? 100 - (used - 80) * 2.5 : 50 - (used - 100) * 2;
    const usedPct = round(used);
    let detail = `${fmtAmount(input.spent)} of ${fmtAmount(input.budget)} spent (${usedPct}%)`;
    if (used > 100) warnings.push(`Budget overrun: ${usedPct}% of budget spent`);
    else if (used >= 90) warnings.push(`Budget nearly exhausted: ${usedPct}% spent`);
    if (donePct !== null && !closed && used - donePct > 25) {
      score -= 15;
      detail += ` · ahead of progress (${donePct}%)`;
      if (used <= 100) warnings.push(`Spending (${usedPct}%) is ahead of progress (${donePct}%)`);
    }
    add('budget', 'Budget', usedPct, score, detail);
  }

  // 5. Open bugs (weighted by severity)
  {
    const entries = (Object.keys(BUG_SEVERITY_PENALTY) as (BugSeverity | 'UNSPECIFIED')[])
      .map((sev) => [sev, input.openBugs[sev] ?? 0] as const)
      .filter(([, n]) => n > 0);
    const count = entries.reduce((s, [, n]) => s + n, 0);
    const penalty = entries.reduce((s, [sev, n]) => s + BUG_SEVERITY_PENALTY[sev] * n, 0);
    const detail = count === 0 ? 'No open bugs' : `${plural(count, 'open bug')} (${entries.map(([sev, n]) => `${n} ${sev.toLowerCase()}`).join(', ')})`;
    add('open_bugs', 'Open bugs', count, 100 - Math.min(100, penalty), detail);
    const severe = (input.openBugs.BLOCKER ?? 0) + (input.openBugs.CRITICAL ?? 0);
    if (severe > 0) warnings.push(`${plural(severe, 'blocker/critical bug')} open`);
  }

  // 6. Team workload
  {
    const { membersWithOpenTasks, overloaded } = input.workload;
    if (membersWithOpenTasks === 0) {
      add('team_workload', 'Team workload', null, null, 'No assigned open work');
    } else {
      const ratio = overloaded.length / membersWithOpenTasks;
      const detail = overloaded.length
        ? `${overloaded.length} of ${plural(membersWithOpenTasks, 'assignee')} over ${WORKLOAD_OPEN_TASK_LIMIT} open tasks`
        : `${plural(membersWithOpenTasks, 'assignee')}, none over ${WORKLOAD_OPEN_TASK_LIMIT} open tasks`;
      add('team_workload', 'Team workload', overloaded.length, 100 - ratio * 150, detail);
      for (const m of overloaded) warnings.push(`${m.name} has ${m.openTasks} open tasks (limit ${WORKLOAD_OPEN_TASK_LIMIT})`);
    }
  }

  const applicable = indicators.filter((i) => i.score !== null && i.weight > 0);
  const weightSum = applicable.reduce((s, i) => s + i.weight, 0);
  const score = weightSum > 0 ? round(applicable.reduce((s, i) => s + (i.score as number) * i.weight, 0) / weightSum) : 100;
  let status: ProjectHealthStatus = score >= 75 ? 'healthy' : score >= 50 ? 'at_risk' : 'critical';
  if (status === 'healthy' && applicable.some((i) => i.status === 'critical' && i.weight >= 15)) status = 'at_risk';

  return { score, status, indicators, warnings };
}
