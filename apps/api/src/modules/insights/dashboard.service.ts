import { Injectable } from '@nestjs/common';
import { Prisma, type ProjectStatus, type TaskStatus } from '@prisma/client';
import {
  ACTIVE_PROJECT_STATUSES,
  OPEN_TASK_STATUSES,
  enumLabel,
  normalizeDashboardLayout,
  type DashboardActivityItem,
  type DashboardAlert,
  type DashboardCharts,
  type DashboardDeadlineItem,
  type DashboardInvoiceItem,
  type DashboardKpis,
  type DashboardLayout,
  type DashboardOnboarding,
  type DashboardProjectItem,
  type DashboardQuery,
  type DashboardSections,
  type DashboardSummaryDto,
  type DashboardTaskItem,
  type PipelineStagePoint,
  type ProjectProfitabilityPoint,
  type WorkloadItem,
} from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { memberInclude } from '../../common/members';
import { dateOnly } from '../../common/serialize';
import {
  addDays,
  addMonths,
  buildMonthlyFinance,
  buildTaskTrend,
  cashProfit,
  dateValue,
  daysBetween,
  fillMonthlyCounts,
  monthBuckets,
  progressPercent,
  resolvePeriod,
  startOfMonth,
  toMoney,
  todayInTz,
  utilizationPercent,
  weekBuckets,
  zonedStartOfDay,
} from './insights.helpers';
import { entityUrl, projectWhere, scopeFor, taskSqlVisibility, taskWhere, type InsightsScope } from './insights.scope';

const BILLED_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'] as const;
const UNPAID_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] as const;
const COUNTED_EXPENSES = ['APPROVED', 'PAID'] as const;
const CLOSED_PROJECT_STATUSES: ProjectStatus[] = ['COMPLETED', 'CANCELLED'];
const OPEN_TASKS = OPEN_TASK_STATUSES as TaskStatus[];
const DEADLINE_WINDOW_DAYS = 14;

interface Ctx {
  tx: Tx;
  scope: InsightsScope;
  tz: string;
  today: string;
  period: { from: string; to: string };
}

type MonthRow = { month: string; total: Prisma.Decimal | null };
type CountRow = { month: string; count: number };
type WeekRow = { week: string; count: number };

const projectInclude = {
  client: { select: { name: true } },
  manager: { include: memberInclude },
} satisfies Prisma.ProjectInclude;
type ProjectRow = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;

const taskInclude = {
  project: { select: { code: true, name: true } },
  assignee: { include: memberInclude },
} satisfies Prisma.TaskInclude;
type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

const invoiceInclude = { client: { select: { name: true } } } satisfies Prisma.InvoiceInclude;
type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

const fullName = (u: { firstName: string; lastName: string } | null | undefined) =>
  u ? `${u.firstName} ${u.lastName}`.trim() : null;

@Injectable()
export class DashboardService {
  constructor(private readonly db: Db) {}

  async summary(q: DashboardQuery): Promise<DashboardSummaryDto> {
    const auth = requireAuth();
    const scope = scopeFor(auth);
    return this.db.tenant(async (tx) => {
      const [profile, tenant] = await Promise.all([
        tx.companyProfile.findFirst({ where: { tenantId: scope.tenantId }, select: { displayName: true, currency: true, timezone: true } }),
        tx.tenant.findFirst({ where: { id: scope.tenantId }, select: { name: true } }),
      ]);
      const tz = profile?.timezone || 'Asia/Kolkata';
      const today = todayInTz(tz);
      const c: Ctx = { tx, scope, tz, today, period: resolvePeriod(q, today) };
      const has = scope.has;
      const finance = has('finance.reports');
      const invoices = has('invoices.view');

      const kpis = await this.kpis(c, finance);
      const charts: DashboardCharts = {
        monthlyFinance: finance ? await this.monthlyFinance(c) : null,
        projectStatusDistribution: scope.projects ? await this.projectStatusDistribution(c) : null,
        taskCompletionTrend: scope.tasks ? await this.taskTrend(c) : null,
        employeeWorkload: null,
        clientAcquisition: has('clients.view') ? await this.clientAcquisition(c) : null,
        leadPipeline: has('leads.view') ? await this.leadPipeline(c) : null,
        projectProfitability: finance ? await this.projectProfitability(c) : null,
      };
      const workload = scope.tasks === 'all' ? await this.workload(c) : null;
      charts.employeeWorkload = workload
        ? [...workload].filter((w) => w.openTasks > 0).sort((a, b) => b.openTasks - a.openTasks || b.overdueTasks - a.overdueTasks).slice(0, 10)
        : null;

      const projectSections = scope.projects ? await this.projectSections(c) : null;
      const sections: DashboardSections = {
        activeProjects: projectSections?.active ?? null,
        overdueProjects: projectSections?.overdue ?? null,
        upcomingDeadlines: await this.upcomingDeadlines(c),
        myTasks: scope.tasks ? await this.myTasks(c) : null,
        recentlyCompletedTasks: scope.tasks ? await this.recentlyCompleted(c) : null,
        teamWorkload: workload
          ? [...workload].sort((a, b) => b.utilizationPercent - a.utilizationPercent || b.openTasks - a.openTasks).slice(0, 10)
          : null,
        recentActivity: await this.recentActivity(c),
        outstandingPayments: invoices ? await this.outstandingPayments(c) : null,
        upcomingInvoices: invoices ? await this.upcomingInvoices(c) : null,
        alerts: await this.alerts(c),
      };

      return {
        generatedAt: new Date().toISOString(),
        companyName: profile?.displayName || tenant?.name || '',
        currency: profile?.currency || 'INR',
        timezone: tz,
        period: c.period,
        scope: {
          projects: scope.projects,
          tasks: scope.tasks,
          finance,
          invoices,
          clients: has('clients.view'),
          leads: has('leads.view'),
          employees: has('employees.view'),
          audit: has('audit.view'),
        },
        kpis,
        charts,
        sections,
        onboarding: await this.onboarding(c),
      };
    });
  }

  // ───────────────────────────── KPIs ─────────────────────────────

  private async kpis({ tx, scope, today, period, tz }: Ctx, finance: boolean): Promise<DashboardKpis> {
    const tenantId = scope.tenantId;
    const k: DashboardKpis = {
      totalProjects: null,
      activeProjects: null,
      completedProjects: null,
      onHoldProjects: null,
      delayedProjects: null,
      totalClients: null,
      activeClients: null,
      totalEmployees: null,
      totalProjectValue: null,
      invoicedRevenue: null,
      paymentsReceived: null,
      outstandingInvoices: null,
      outstandingInvoicesCount: null,
      totalExpenses: null,
      estimatedProfit: null,
      pendingTasks: null,
      overdueTasks: null,
      openBugs: null,
    };
    const todayD = dateValue(today);

    if (scope.projects) {
      const groups = await tx.project.groupBy({ by: ['status'], where: projectWhere(scope), _count: { _all: true } });
      const count = (pred: (s: ProjectStatus) => boolean) => groups.filter((g) => pred(g.status)).reduce((n, g) => n + g._count._all, 0);
      k.totalProjects = count(() => true);
      k.activeProjects = count((s) => (ACTIVE_PROJECT_STATUSES as string[]).includes(s));
      k.completedProjects = count((s) => s === 'COMPLETED');
      k.onHoldProjects = count((s) => s === 'ON_HOLD');
      k.delayedProjects = await tx.project.count({
        where: projectWhere(scope, {
          OR: [
            { status: { in: ['DELAYED', 'AT_RISK'] } },
            { dueDate: { lt: todayD }, status: { notIn: CLOSED_PROJECT_STATUSES } },
          ],
        }),
      });
    }

    if (scope.has('clients.view')) {
      const groups = await tx.client.groupBy({ by: ['status'], where: { tenantId, deletedAt: null }, _count: { _all: true } });
      k.totalClients = groups.reduce((n, g) => n + g._count._all, 0);
      k.activeClients = groups.find((g) => g.status === 'ACTIVE')?._count._all ?? 0;
    }

    if (scope.has('employees.view')) {
      k.totalEmployees = await tx.membership.count({ where: { tenantId, status: 'ACTIVE', role: { key: { not: 'client' } } } });
    }

    if (finance) {
      const fromD = dateValue(period.from);
      const toD = dateValue(period.to);
      const fromTs = zonedStartOfDay(period.from, tz);
      const toTs = zonedStartOfDay(addDays(period.to, 1), tz);
      const [value, invoiced, collected, outstanding, expenses] = await Promise.all([
        tx.project.aggregate({ where: { tenantId, deletedAt: null, status: { not: 'CANCELLED' } }, _sum: { contractValue: true } }),
        tx.invoice.aggregate({
          where: { tenantId, status: { in: [...BILLED_STATUSES] }, issueDate: { gte: fromD, lte: toD } },
          _sum: { total: true },
        }),
        tx.payment.aggregate({
          where: { tenantId, status: 'SUCCEEDED', receivedAt: { gte: fromTs, lt: toTs } },
          _sum: { amount: true },
        }),
        tx.invoice.aggregate({
          where: { tenantId, status: { in: [...UNPAID_STATUSES] }, balanceDue: { gt: 0 } },
          _sum: { balanceDue: true },
          _count: { _all: true },
        }),
        tx.expense.aggregate({
          where: { tenantId, status: { in: [...COUNTED_EXPENSES] }, expenseDate: { gte: fromD, lte: toD } },
          _sum: { amount: true },
        }),
      ]);
      k.totalProjectValue = toMoney(value._sum.contractValue);
      k.invoicedRevenue = toMoney(invoiced._sum.total);
      k.paymentsReceived = toMoney(collected._sum.amount);
      k.outstandingInvoices = toMoney(outstanding._sum.balanceDue);
      k.outstandingInvoicesCount = outstanding._count._all;
      k.totalExpenses = toMoney(expenses._sum.amount);
      k.estimatedProfit = cashProfit(collected._sum.amount, expenses._sum.amount);
    }

    if (scope.tasks) {
      const [pending, overdue, bugs] = await Promise.all([
        tx.task.count({ where: taskWhere(scope, { status: { in: OPEN_TASKS } }) }),
        tx.task.count({ where: taskWhere(scope, { status: { in: OPEN_TASKS }, dueDate: { lt: todayD } }) }),
        tx.task.count({ where: taskWhere(scope, { type: 'BUG', status: { not: 'DONE' } }) }),
      ]);
      k.pendingTasks = pending;
      k.overdueTasks = overdue;
      k.openBugs = bugs;
    }
    return k;
  }

  // ───────────────────────────── Charts ─────────────────────────────

  private async monthlyFinance({ tx, scope, tz, period }: Ctx) {
    const buckets = monthBuckets(period.to, 12);
    const start = buckets[0]!.start;
    const endExcl = addMonths(startOfMonth(period.to), 1);
    const startTs = zonedStartOfDay(start, tz);
    const endTs = zonedStartOfDay(endExcl, tz);
    const t = scope.tenantId;
    const invoiced = await tx.$queryRaw<MonthRow[]>`
      SELECT to_char(issue_date, 'YYYY-MM') AS month, SUM(total) AS total FROM invoices
      WHERE tenant_id = ${t}::uuid AND status::text IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE')
        AND issue_date >= ${start}::date AND issue_date < ${endExcl}::date
      GROUP BY 1`;
    const collected = await tx.$queryRaw<MonthRow[]>`
      SELECT to_char(received_at AT TIME ZONE ${tz}, 'YYYY-MM') AS month, SUM(amount) AS total FROM payments
      WHERE tenant_id = ${t}::uuid AND status::text = 'SUCCEEDED' AND received_at >= ${startTs} AND received_at < ${endTs}
      GROUP BY 1`;
    const expenses = await tx.$queryRaw<MonthRow[]>`
      SELECT to_char(expense_date, 'YYYY-MM') AS month, SUM(amount) AS total FROM expenses
      WHERE tenant_id = ${t}::uuid AND status::text IN ('APPROVED', 'PAID')
        AND expense_date >= ${start}::date AND expense_date < ${endExcl}::date
      GROUP BY 1`;
    return buildMonthlyFinance(buckets, invoiced, collected, expenses);
  }

  private async projectStatusDistribution({ tx, scope }: Ctx) {
    const groups = await tx.project.groupBy({ by: ['status'], where: projectWhere(scope), _count: { _all: true } });
    const order = ['PLANNING', 'NOT_STARTED', 'IN_PROGRESS', 'ON_HOLD', 'AT_RISK', 'DELAYED', 'COMPLETED', 'CANCELLED'];
    return groups
      .map((g) => ({ status: g.status, count: g._count._all }))
      .filter((g) => g.count > 0)
      .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  }

  private async taskTrend({ tx, scope, tz, period }: Ctx) {
    const buckets = weekBuckets(period.to, 8);
    const startTs = zonedStartOfDay(buckets[0]!.weekStart, tz);
    const endTs = zonedStartOfDay(addDays(buckets[buckets.length - 1]!.weekStart, 7), tz);
    const vis = taskSqlVisibility(scope);
    const created = await tx.$queryRaw<WeekRow[]>`
      SELECT to_char(date_trunc('week', t.created_at AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS week, COUNT(*)::int AS count
      FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE ${vis} AND t.created_at >= ${startTs} AND t.created_at < ${endTs}
      GROUP BY 1`;
    const completed = await tx.$queryRaw<WeekRow[]>`
      SELECT to_char(date_trunc('week', t.completed_at AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS week, COUNT(*)::int AS count
      FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE ${vis} AND t.status::text = 'DONE' AND t.completed_at >= ${startTs} AND t.completed_at < ${endTs}
      GROUP BY 1`;
    return buildTaskTrend(buckets, created, completed);
  }

  private async clientAcquisition({ tx, scope, tz, period }: Ctx) {
    const buckets = monthBuckets(period.to, 12);
    const startTs = zonedStartOfDay(buckets[0]!.start, tz);
    const endTs = zonedStartOfDay(addMonths(startOfMonth(period.to), 1), tz);
    const rows = await tx.$queryRaw<CountRow[]>`
      SELECT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM') AS month, COUNT(*)::int AS count FROM clients
      WHERE tenant_id = ${scope.tenantId}::uuid AND deleted_at IS NULL AND created_at >= ${startTs} AND created_at < ${endTs}
      GROUP BY 1`;
    return fillMonthlyCounts(buckets, rows);
  }

  private async leadPipeline({ tx, scope }: Ctx): Promise<PipelineStagePoint[]> {
    const stages = await tx.pipelineStage.findMany({ where: { tenantId: scope.tenantId, type: 'OPEN' }, orderBy: { position: 'asc' } });
    if (!stages.length) return [];
    const groups = await tx.lead.groupBy({
      by: ['stageId'],
      where: { tenantId: scope.tenantId, deletedAt: null, stageId: { in: stages.map((s) => s.id) } },
      _count: { _all: true },
      _sum: { budget: true },
    });
    const byStage = new Map(groups.map((g) => [g.stageId, g]));
    return stages.map((s) => ({
      stageId: s.id,
      name: s.name,
      color: s.color,
      count: byStage.get(s.id)?._count._all ?? 0,
      value: toMoney(byStage.get(s.id)?._sum.budget),
    }));
  }

  private async projectProfitability({ tx, scope }: Ctx): Promise<ProjectProfitabilityPoint[]> {
    const tenantId = scope.tenantId;
    const projects = await tx.project.findMany({
      where: { tenantId, deletedAt: null, status: { not: 'CANCELLED' } },
      orderBy: [{ contractValue: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 8,
      select: { id: true, code: true, name: true, contractValue: true },
    });
    if (!projects.length) return [];
    const ids = projects.map((p) => p.id);
    const [inv, exp] = await Promise.all([
      tx.invoice.groupBy({ by: ['projectId'], where: { tenantId, projectId: { in: ids }, status: { in: [...BILLED_STATUSES] } }, _sum: { total: true } }),
      tx.expense.groupBy({ by: ['projectId'], where: { tenantId, projectId: { in: ids }, status: { in: [...COUNTED_EXPENSES] } }, _sum: { amount: true } }),
    ]);
    const invMap = new Map(inv.map((r) => [r.projectId, new Prisma.Decimal(r._sum.total ?? 0)]));
    const expMap = new Map(exp.map((r) => [r.projectId, new Prisma.Decimal(r._sum.amount ?? 0)]));
    return projects.map((p) => {
      const contract = new Prisma.Decimal(p.contractValue ?? 0);
      const invoiced = invMap.get(p.id) ?? new Prisma.Decimal(0);
      const expenses = expMap.get(p.id) ?? new Prisma.Decimal(0);
      const revenue = Prisma.Decimal.max(contract, invoiced);
      return {
        projectId: p.id,
        code: p.code,
        name: p.name,
        contractValue: contract.toFixed(2),
        invoiced: invoiced.toFixed(2),
        expenses: expenses.toFixed(2),
        margin: revenue.minus(expenses).toFixed(2),
      };
    });
  }

  /** Workload of members over the visible task scope (tasks.view_all only). */
  private async workload({ tx, scope, today }: Ctx): Promise<WorkloadItem[]> {
    const open = await tx.task.groupBy({
      by: ['assigneeId'],
      where: taskWhere(scope, { status: { in: OPEN_TASKS }, assigneeId: { not: null } }),
      _count: { _all: true },
      _sum: { estimateHours: true },
    });
    const overdue = await tx.task.groupBy({
      by: ['assigneeId'],
      where: taskWhere(scope, { status: { in: OPEN_TASKS }, assigneeId: { not: null }, dueDate: { lt: dateValue(today) } }),
      _count: { _all: true },
    });
    const openMap = new Map(open.map((g) => [g.assigneeId!, g]));
    const overdueMap = new Map(overdue.map((g) => [g.assigneeId!, g._count._all]));
    const memberWhere: Prisma.MembershipWhereInput = scope.taskProjectsAll
      ? { tenantId: scope.tenantId, status: 'ACTIVE' }
      : { tenantId: scope.tenantId, status: 'ACTIVE', id: { in: [...openMap.keys()] } };
    const members = await tx.membership.findMany({
      where: memberWhere,
      take: 200,
      orderBy: { joinedAt: 'asc' },
      include: { ...memberInclude, employee: { select: { designation: true, weeklyCapacityHours: true } } },
    });
    return members.map((m) => {
      const g = openMap.get(m.id);
      const hours = Number(g?._sum.estimateHours ?? 0);
      const capacity = Number(m.employee?.weeklyCapacityHours ?? 40);
      return {
        membershipId: m.id,
        name: fullName(m.user) ?? '',
        avatarUrl: m.user.avatarUrl,
        designation: m.employee?.designation ?? null,
        openTasks: g?._count._all ?? 0,
        overdueTasks: overdueMap.get(m.id) ?? 0,
        estimatedHours: Math.round(hours * 10) / 10,
        weeklyCapacityHours: capacity,
        utilizationPercent: utilizationPercent(hours, capacity),
      };
    });
  }

  // ───────────────────────────── Sections ─────────────────────────────

  private async projectSections({ tx, scope, today }: Ctx) {
    const todayD = dateValue(today);
    const [active, overdue] = await Promise.all([
      tx.project.findMany({
        where: projectWhere(scope, { status: { in: ACTIVE_PROJECT_STATUSES as ProjectStatus[] } }),
        orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: 6,
        include: projectInclude,
      }),
      tx.project.findMany({
        where: projectWhere(scope, { dueDate: { lt: todayD }, status: { notIn: CLOSED_PROJECT_STATUSES } }),
        orderBy: [{ dueDate: 'asc' }],
        take: 6,
        include: projectInclude,
      }),
    ]);
    const ids = [...new Set([...active, ...overdue].map((p) => p.id))];
    const counts = ids.length
      ? await tx.task.groupBy({
          by: ['projectId', 'status'],
          where: { tenantId: scope.tenantId, deletedAt: null, projectId: { in: ids } },
          _count: { _all: true },
        })
      : [];
    const progress = new Map<string, { total: number; done: number }>();
    for (const g of counts) {
      const p = progress.get(g.projectId) ?? { total: 0, done: 0 };
      p.total += g._count._all;
      if (g.status === 'DONE') p.done += g._count._all;
      progress.set(g.projectId, p);
    }
    const map = (p: ProjectRow): DashboardProjectItem => {
      const pr = progress.get(p.id) ?? { total: 0, done: 0 };
      const due = dateOnly(p.dueDate);
      const daysOverdue = due && due < today && !CLOSED_PROJECT_STATUSES.includes(p.status) ? daysBetween(due, today) : 0;
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        status: p.status,
        clientName: p.client?.name ?? null,
        managerName: fullName(p.manager?.user),
        dueDate: due,
        progress: progressPercent(pr.done, pr.total),
        totalTasks: pr.total,
        doneTasks: pr.done,
        isOverdue: daysOverdue > 0,
        daysOverdue,
        url: `/projects/${p.id}`,
      };
    };
    return { active: active.map(map), overdue: overdue.map(map) };
  }

  private mapTask(t: TaskRow, today: string): DashboardTaskItem {
    const due = dateOnly(t.dueDate);
    return {
      id: t.id,
      key: `${t.project.code}-${t.number}`,
      title: t.title,
      type: t.type,
      status: t.status,
      priority: t.priority,
      dueDate: due,
      completedAt: t.completedAt?.toISOString() ?? null,
      projectId: t.projectId,
      projectName: t.project.name,
      assigneeName: fullName(t.assignee?.user),
      isOverdue: !!due && due < today && t.status !== 'DONE',
      url: `/tasks?task=${t.id}`,
    };
  }

  private async myTasks({ tx, scope, today }: Ctx) {
    const rows = await tx.task.findMany({
      where: { tenantId: scope.tenantId, deletedAt: null, project: { deletedAt: null }, assigneeId: scope.membershipId, status: { in: OPEN_TASKS } },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { priority: 'desc' }, { createdAt: 'asc' }],
      take: 8,
      include: taskInclude,
    });
    return rows.map((t) => this.mapTask(t, today));
  }

  private async recentlyCompleted({ tx, scope, today }: Ctx) {
    const rows = await tx.task.findMany({
      where: taskWhere(scope, { status: 'DONE' }),
      orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
      take: 8,
      include: taskInclude,
    });
    return rows.map((t) => this.mapTask(t, today));
  }

  private async upcomingDeadlines({ tx, scope, today }: Ctx): Promise<DashboardDeadlineItem[]> {
    const range = { gte: dateValue(today), lte: dateValue(addDays(today, DEADLINE_WINDOW_DAYS)) };
    const items: DashboardDeadlineItem[] = [];
    if (scope.projects) {
      const [projects, milestones] = await Promise.all([
        tx.project.findMany({
          where: projectWhere(scope, { dueDate: range, status: { notIn: CLOSED_PROJECT_STATUSES } }),
          orderBy: { dueDate: 'asc' },
          take: 10,
          select: { id: true, name: true, code: true, dueDate: true, status: true, client: { select: { name: true } } },
        }),
        tx.milestone.findMany({
          where: { tenantId: scope.tenantId, dueDate: range, status: { notIn: ['COMPLETED'] }, project: projectWhere(scope) },
          orderBy: { dueDate: 'asc' },
          take: 10,
          select: { id: true, name: true, dueDate: true, status: true, project: { select: { id: true, name: true } } },
        }),
      ]);
      for (const p of projects) {
        items.push({ kind: 'project', id: p.id, title: p.name, subtitle: p.client?.name ?? p.code, dueDate: dateOnly(p.dueDate)!, status: p.status, url: `/projects/${p.id}` });
      }
      for (const m of milestones) {
        items.push({ kind: 'milestone', id: m.id, title: m.name, subtitle: m.project.name, dueDate: dateOnly(m.dueDate)!, status: m.status, url: `/projects/${m.project.id}` });
      }
    }
    const tasks = await tx.task.findMany({
      where: { tenantId: scope.tenantId, deletedAt: null, project: { deletedAt: null }, assigneeId: scope.membershipId, status: { in: OPEN_TASKS }, dueDate: range },
      orderBy: { dueDate: 'asc' },
      take: 10,
      select: { id: true, number: true, title: true, dueDate: true, status: true, project: { select: { code: true, name: true } } },
    });
    for (const t of tasks) {
      items.push({
        kind: 'task',
        id: t.id,
        title: `${t.project.code}-${t.number}: ${t.title}`,
        subtitle: t.project.name,
        dueDate: dateOnly(t.dueDate)!,
        status: t.status,
        url: `/tasks?task=${t.id}`,
      });
    }
    const rank = { project: 0, milestone: 1, task: 2 } as const;
    return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || rank[a.kind] - rank[b.kind]).slice(0, 12);
  }

  private async recentActivity({ tx, scope }: Ctx): Promise<DashboardSections['recentActivity']> {
    if (scope.has('audit.view')) {
      const logs = await tx.auditLog.findMany({ where: { tenantId: scope.tenantId }, orderBy: { createdAt: 'desc' }, take: 10 });
      return {
        source: 'audit',
        items: logs.map(
          (l): DashboardActivityItem => ({
            id: l.id,
            actorName: l.actorName,
            action: l.action,
            summary: l.summary ?? enumLabel(l.action.replace(/\./g, '_')),
            entityType: l.entityType,
            entityId: l.entityId,
            createdAt: l.createdAt.toISOString(),
            url: l.action.endsWith('.deleted') ? null : entityUrl(l.entityType, l.entityId),
          }),
        ),
      };
    }
    if (!scope.tasks) return null;
    const acts = await tx.taskActivity.findMany({
      where: { tenantId: scope.tenantId, task: taskWhere(scope) },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { actor: { include: memberInclude }, task: { select: { id: true, number: true, title: true, project: { select: { code: true } } } } },
    });
    return {
      source: 'tasks',
      items: acts.map((a) => ({
        id: a.id,
        actorName: fullName(a.actor?.user),
        action: `task.${a.type}`,
        summary: `${enumLabel(a.type.replace(/\./g, '_'))} · ${a.task.project.code}-${a.task.number} ${a.task.title}`,
        entityType: 'task',
        entityId: a.task.id,
        createdAt: a.createdAt.toISOString(),
        url: `/tasks?task=${a.task.id}`,
      })),
    };
  }

  private mapInvoice(i: InvoiceRow, today: string): DashboardInvoiceItem {
    const due = dateOnly(i.dueDate)!;
    const unpaid = (UNPAID_STATUSES as readonly string[]).includes(i.status) && new Prisma.Decimal(i.balanceDue).gt(0);
    const daysOverdue = unpaid && due < today ? daysBetween(due, today) : 0;
    return {
      id: i.id,
      number: i.number,
      clientName: i.client.name,
      status: i.status,
      issueDate: dateOnly(i.issueDate)!,
      dueDate: due,
      total: toMoney(i.total),
      balanceDue: toMoney(i.balanceDue),
      currency: i.currency,
      isOverdue: daysOverdue > 0 || i.status === 'OVERDUE',
      daysOverdue,
      url: `/finance/invoices/${i.id}`,
    };
  }

  private async outstandingPayments({ tx, scope, today }: Ctx) {
    const rows = await tx.invoice.findMany({
      where: { tenantId: scope.tenantId, status: { in: [...UNPAID_STATUSES] }, balanceDue: { gt: 0 } },
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
      take: 8,
      include: invoiceInclude,
    });
    return rows.map((i) => this.mapInvoice(i, today));
  }

  private async upcomingInvoices({ tx, scope, today }: Ctx) {
    const rows = await tx.invoice.findMany({
      where: {
        tenantId: scope.tenantId,
        OR: [
          { status: 'DRAFT' },
          { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, balanceDue: { gt: 0 }, dueDate: { gte: dateValue(today), lte: dateValue(addDays(today, DEADLINE_WINDOW_DAYS)) } },
        ],
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
      take: 8,
      include: invoiceInclude,
    });
    return rows.map((i) => ({ ...this.mapInvoice(i, today), reason: i.status === 'DRAFT' ? ('draft' as const) : ('due_soon' as const) }));
  }

  private async alerts({ tx, scope, today }: Ctx): Promise<DashboardAlert[]> {
    const tenantId = scope.tenantId;
    const alerts: DashboardAlert[] = [];
    if (scope.has('invoices.view')) {
      const where: Prisma.InvoiceWhereInput = {
        tenantId,
        balanceDue: { gt: 0 },
        OR: [{ status: 'OVERDUE' }, { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: dateValue(today) } }],
      };
      const overdue = await tx.invoice.aggregate({ where, _count: { _all: true }, _sum: { balanceDue: true } });
      if (overdue._count._all > 0) {
        alerts.push({
          id: 'overdue-invoices',
          severity: 'critical',
          title: `${overdue._count._all} overdue invoice${overdue._count._all === 1 ? '' : 's'}`,
          description: `${toMoney(overdue._sum.balanceDue)} is past due. Follow up with the clients.`,
          url: '/finance/invoices?status=OVERDUE',
        });
      }
    }
    if (scope.has('finance.reports')) {
      const spend = await tx.expense.groupBy({
        by: ['projectId'],
        where: { tenantId, projectId: { not: null }, status: { in: [...COUNTED_EXPENSES] } },
        _sum: { amount: true },
      });
      if (spend.length) {
        const budgets = await tx.project.findMany({
          where: { tenantId, deletedAt: null, id: { in: spend.map((s) => s.projectId!) }, budget: { not: null }, status: { not: 'CANCELLED' } },
          select: { id: true, name: true, budget: true },
        });
        const spendMap = new Map(spend.map((s) => [s.projectId!, new Prisma.Decimal(s._sum.amount ?? 0)]));
        const over = budgets.filter((p) => spendMap.get(p.id)!.gt(p.budget!));
        if (over.length) {
          alerts.push({
            id: 'projects-over-budget',
            severity: 'warning',
            title: `${over.length} project${over.length === 1 ? '' : 's'} over budget`,
            description: `${over.slice(0, 3).map((p) => p.name).join(', ')}${over.length > 3 ? '…' : ''} — expenses exceed the budget.`,
            url: over.length === 1 ? `/projects/${over[0]!.id}` : '/projects',
          });
        }
      }
    }
    if (scope.has('integrations.view') || scope.has('integrations.manage')) {
      const errors = await tx.integrationConnection.findMany({ where: { tenantId, status: 'ERROR' }, select: { provider: true, displayName: true }, take: 5 });
      if (errors.length) {
        alerts.push({
          id: 'integration-errors',
          severity: 'warning',
          title: `${errors.length} integration${errors.length === 1 ? ' needs' : 's need'} attention`,
          description: `${errors.map((e) => e.displayName || e.provider).join(', ')} reported an error.`,
          url: '/integrations/connected',
        });
      }
    }
    if (scope.has('subscription.view')) {
      const sub = await tx.subscription.findFirst({ where: { tenantId }, select: { status: true, trialEndsAt: true } });
      if (sub?.status === 'TRIALING' && sub.trialEndsAt) {
        const msLeft = sub.trialEndsAt.getTime() - Date.now();
        const days = Math.ceil(msLeft / 86_400_000);
        if (msLeft <= 0) {
          alerts.push({ id: 'trial-ended', severity: 'critical', title: 'Your trial has ended', description: 'Choose a plan to keep using Splec Business Suite.', url: '/settings/subscription' });
        } else if (days <= 7) {
          alerts.push({
            id: 'trial-ending',
            severity: days <= 2 ? 'critical' : 'info',
            title: `Trial ends in ${days} day${days === 1 ? '' : 's'}`,
            description: 'Choose a plan to avoid interruption.',
            url: '/settings/subscription',
          });
        }
      }
    }
    return alerts;
  }

  private async onboarding({ tx, scope }: Ctx): Promise<DashboardOnboarding> {
    const tenantId = scope.tenantId;
    const has = scope.has;
    const team = has('employees.view') || has('employees.invite');
    const [members, invites, clients, projects, invoices, integrations] = await Promise.all([
      team ? tx.membership.count({ where: { tenantId, status: 'ACTIVE', role: { key: { not: 'client' } } } }) : null,
      team ? tx.invitation.count({ where: { tenantId, status: 'PENDING' } }) : null,
      has('clients.view') ? tx.client.count({ where: { tenantId, deletedAt: null } }) : null,
      scope.projects ? tx.project.count({ where: { tenantId, deletedAt: null } }) : null,
      has('invoices.view') ? tx.invoice.count({ where: { tenantId } }) : null,
      has('integrations.view') || has('integrations.manage') ? tx.integrationConnection.count({ where: { tenantId, status: 'CONNECTED' } }) : null,
    ]);
    return {
      teamInvited: members === null ? null : members > 1 || (invites ?? 0) > 0,
      clientAdded: clients === null ? null : clients > 0,
      projectCreated: projects === null ? null : projects > 0,
      invoiceCreated: invoices === null ? null : invoices > 0,
      integrationConnected: integrations === null ? null : integrations > 0,
    };
  }

  // ───────────────────────────── Layout ─────────────────────────────

  async getLayout(): Promise<DashboardLayout> {
    const auth = requireAuth();
    const m = await this.db.tenant((tx) =>
      tx.membership.findFirst({ where: { id: auth.membershipId!, tenantId: auth.tenantId! }, select: { dashboardLayout: true } }),
    );
    return normalizeDashboardLayout(m?.dashboardLayout ?? null);
  }

  async saveLayout(input: DashboardLayout): Promise<DashboardLayout> {
    const auth = requireAuth();
    const layout = normalizeDashboardLayout(input);
    await this.db.tenant((tx) =>
      tx.membership.updateMany({
        where: { id: auth.membershipId!, tenantId: auth.tenantId! },
        data: { dashboardLayout: layout as unknown as Prisma.InputJsonValue },
      }),
    );
    return layout;
  }
}
