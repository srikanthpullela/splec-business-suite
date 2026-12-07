import { Link } from 'react-router';
import {
  CalendarClock,
  CircleCheck,
  ClipboardList,
  FileText,
  Flag,
  FolderKanban,
  History,
  ListTodo,
  Receipt,
  Users,
  Wallet,
} from 'lucide-react';
import {
  enumLabel,
  type DashboardActivityItem,
  type DashboardAlert,
  type DashboardDeadlineItem,
  type DashboardInvoiceItem,
  type DashboardProjectItem,
  type DashboardTaskItem,
  type WorkloadItem,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Tooltip } from '@/components/ui/tooltip';
import { cn, formatCurrency, formatDate, formatRelative, pluralize } from '@/lib/utils';
import { ProgressBar, RowLink, WidgetCard } from './widget';

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function dueLabel(due: string, today: string): string {
  const d = dayDiff(today, due);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d < 0) return `${-d} days overdue`;
  if (d < 7) return `In ${d} days`;
  return formatDate(due, 'd MMM');
}

// ───────────────────────────── Projects ─────────────────────────────

function ProjectRow({ p, today }: { p: DashboardProjectItem; today: string }) {
  const tone = p.isOverdue ? 'danger' : p.status === 'AT_RISK' || p.status === 'DELAYED' ? 'warning' : p.progress >= 100 ? 'success' : 'primary';
  return (
    <RowLink to={p.url} className="items-start">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{p.name}</span>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{p.code}</span>
        </div>
        <div className="flex items-center gap-3">
          <ProgressBar value={p.progress} tone={tone} label={`${p.name} progress`} className="flex-1" />
          <span className="w-9 text-right text-xs font-medium tabular-nums">{p.progress}%</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {p.clientName && <span className="truncate">{p.clientName}</span>}
          <span>{p.totalTasks ? `${p.doneTasks}/${p.totalTasks} tasks` : 'No tasks yet'}</span>
          {p.dueDate && <span className={cn(p.isOverdue && 'font-medium text-destructive')}>{p.isOverdue ? `${pluralize(p.daysOverdue, 'day')} overdue` : `Due ${dueLabel(p.dueDate, today).toLowerCase()}`}</span>}
        </div>
      </div>
      <StatusBadge status={p.status} className="shrink-0" />
    </RowLink>
  );
}

export function ActiveProjectsSection({ items, today, canCreate, className }: { items: DashboardProjectItem[]; today: string; canCreate: boolean; className?: string }) {
  return (
    <WidgetCard title="Active projects" description="Ordered by due date" href="/projects" className={className}>
      {items.length === 0 ? (
        <EmptyState
          compact
          icon={FolderKanban}
          title="No active projects"
          description="Projects in planning or in progress will appear here."
          action={canCreate ? <Link className="text-sm font-medium text-primary hover:underline" to="/projects?new=1">Create a project</Link> : undefined}
        />
      ) : (
        <div className="divide-y divide-border/60">
          {items.map((p) => (
            <ProjectRow key={p.id} p={p} today={today} />
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

export function OverdueProjectsSection({ items, today, className }: { items: DashboardProjectItem[]; today: string; className?: string }) {
  return (
    <WidgetCard title="Overdue projects" description="Past due date and not completed" href="/projects" className={className}>
      {items.length === 0 ? (
        <EmptyState compact icon={CircleCheck} title="Nothing overdue" description="Every open project is within its due date." />
      ) : (
        <div className="divide-y divide-border/60">
          {items.map((p) => (
            <ProjectRow key={p.id} p={p} today={today} />
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Deadlines timeline ─────────────────────────────

const KIND_ICON = { project: FolderKanban, milestone: Flag, task: ListTodo } as const;

export function UpcomingDeadlinesSection({ items, today, className }: { items: DashboardDeadlineItem[]; today: string; className?: string }) {
  const groups = new Map<string, DashboardDeadlineItem[]>();
  for (const i of items) groups.set(i.dueDate, [...(groups.get(i.dueDate) ?? []), i]);
  return (
    <WidgetCard title="Upcoming deadlines" description="Next 14 days" className={className}>
      {items.length === 0 ? (
        <EmptyState compact icon={CalendarClock} title="No upcoming deadlines" description="Project, milestone and task due dates in the next two weeks show up here." />
      ) : (
        <ol className="relative space-y-4 before:absolute before:inset-y-1 before:left-[5px] before:w-px before:bg-border">
          {[...groups.entries()].map(([date, list]) => {
            const soon = dayDiff(today, date) <= 1;
            return (
              <li key={date} className="relative pl-6">
                <span className={cn('absolute left-0 top-1 size-[11px] rounded-full border-2 border-card', soon ? 'bg-warning' : 'bg-primary')} />
                <p className={cn('mb-1 text-xs font-semibold', soon ? 'text-warning' : 'text-muted-foreground')}>
                  {dueLabel(date, today)} <span className="font-normal text-muted-foreground">· {formatDate(date, 'EEE, d MMM')}</span>
                </p>
                <div className="space-y-0.5">
                  {list.map((i) => {
                    const Icon = KIND_ICON[i.kind];
                    return (
                      <RowLink key={`${i.kind}-${i.id}`} to={i.url} className="py-1.5">
                        <Icon className="size-4 shrink-0 text-muted-foreground" aria-label={i.kind} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm">{i.title}</p>
                          {i.subtitle && <p className="truncate text-xs text-muted-foreground">{enumLabel(i.kind)} · {i.subtitle}</p>}
                        </div>
                      </RowLink>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Tasks ─────────────────────────────

function TaskRow({ t, today, completed }: { t: DashboardTaskItem; today: string; completed?: boolean }) {
  return (
    <RowLink to={t.url}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">
          <span className="mr-1.5 font-mono text-xs text-muted-foreground">{t.key}</span>
          {t.title}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {t.projectName}
          {completed && t.assigneeName ? ` · ${t.assigneeName}` : ''}
        </p>
      </div>
      {completed ? (
        <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(t.completedAt)}</span>
      ) : (
        <div className="flex shrink-0 items-center gap-2">
          {t.type === 'BUG' && <Badge variant="danger">Bug</Badge>}
          <StatusBadge status={t.priority} dot={false} className="hidden sm:inline-flex" />
          {t.dueDate && <span className={cn('w-20 text-right text-xs', t.isOverdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>{dueLabel(t.dueDate, today)}</span>}
        </div>
      )}
    </RowLink>
  );
}

export function MyTasksSection({ items, today, className }: { items: DashboardTaskItem[]; today: string; className?: string }) {
  return (
    <WidgetCard title="My tasks" description="Open tasks assigned to you" href="/tasks" className={className}>
      {items.length === 0 ? (
        <EmptyState compact icon={ClipboardList} title="You're all caught up" description="Tasks assigned to you will appear here." />
      ) : (
        <div className="divide-y divide-border/60">
          {items.map((t) => (
            <TaskRow key={t.id} t={t} today={today} />
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

export function RecentlyCompletedSection({ items, today, className }: { items: DashboardTaskItem[]; today: string; className?: string }) {
  return (
    <WidgetCard title="Recently completed" href="/tasks" className={className}>
      {items.length === 0 ? (
        <EmptyState compact icon={CircleCheck} title="No completed tasks yet" description="Finished work will be celebrated here." />
      ) : (
        <div className="divide-y divide-border/60">
          {items.map((t) => (
            <TaskRow key={t.id} t={t} today={today} completed />
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Team workload ─────────────────────────────

export function TeamWorkloadSection({ items, className }: { items: WorkloadItem[]; className?: string }) {
  return (
    <WidgetCard title="Team workload" description="Estimated open hours vs weekly capacity" href="/people/employees" hrefLabel="Team" className={className}>
      {items.length === 0 ? (
        <EmptyState compact icon={Users} title="No team members yet" description="Invite teammates and assign tasks to balance workload." />
      ) : (
        <div className="space-y-3">
          {items.map((w) => {
            const tone = w.utilizationPercent > 100 ? 'danger' : w.utilizationPercent > 80 ? 'warning' : 'primary';
            return (
              <Link key={w.membershipId} to={`/people/employees/${w.membershipId}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-1 hover:bg-accent">
                <Avatar name={w.name} src={w.avatarUrl} size="sm" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-sm font-medium">{w.name}</span>
                    <Tooltip content={`${w.estimatedHours}h estimated of ${w.weeklyCapacityHours}h/week`}>
                      <span className={cn('shrink-0 tabular-nums', tone === 'danger' ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                        {w.utilizationPercent}%
                      </span>
                    </Tooltip>
                  </div>
                  <ProgressBar value={w.utilizationPercent} tone={tone} label={`${w.name} utilization`} />
                  <p className="text-[11px] text-muted-foreground">
                    {pluralize(w.openTasks, 'open task')}
                    {w.overdueTasks > 0 && <span className="text-destructive"> · {w.overdueTasks} overdue</span>}
                    {w.designation && ` · ${w.designation}`}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Activity ─────────────────────────────

export function RecentActivitySection({ data, className }: { data: { source: 'audit' | 'tasks'; items: DashboardActivityItem[] }; className?: string }) {
  return (
    <WidgetCard
      title="Recent activity"
      description={data.source === 'audit' ? 'Latest changes across the company' : 'Latest updates on your tasks'}
      href={data.source === 'audit' ? '/settings/audit-logs' : undefined}
      hrefLabel="Audit log"
      className={className}
    >
      {data.items.length === 0 ? (
        <EmptyState compact icon={History} title="No activity yet" description="Changes made by your team will show up here." />
      ) : (
        <ul className="space-y-1">
          {data.items.map((a) => {
            const body = (
              <>
                <Avatar name={a.actorName ?? 'System'} size="xs" className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm">
                    <span className="font-medium">{a.actorName ?? 'System'}</span> <span className="text-muted-foreground">·</span> {a.summary}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{formatRelative(a.createdAt)}</p>
                </div>
              </>
            );
            return (
              <li key={a.id}>
                {a.url ? (
                  <RowLink to={a.url} className="items-start py-1.5">
                    {body}
                  </RowLink>
                ) : (
                  <div className="-mx-2 flex items-start gap-3 px-2 py-1.5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Invoices ─────────────────────────────

function InvoiceRow({ i, today, reason }: { i: DashboardInvoiceItem; today: string; reason?: 'draft' | 'due_soon' }) {
  return (
    <RowLink to={i.url}>
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-muted-foreground">
        <Receipt className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{i.number}</p>
        <p className="truncate text-xs text-muted-foreground">{i.clientName}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-medium tabular-nums">{formatCurrency(reason === 'draft' ? i.total : i.balanceDue, i.currency)}</p>
        {reason === 'draft' ? (
          <Badge variant="neutral">Draft</Badge>
        ) : i.isOverdue ? (
          <span className="text-xs font-medium text-destructive">{i.daysOverdue > 0 ? `${pluralize(i.daysOverdue, 'day')} overdue` : 'Overdue'}</span>
        ) : (
          <span className="text-xs text-muted-foreground">Due {dueLabel(i.dueDate, today).toLowerCase()}</span>
        )}
      </div>
    </RowLink>
  );
}

export function OutstandingPaymentsSection({ items, today, className }: { items: DashboardInvoiceItem[]; today: string; className?: string }) {
  return (
    <WidgetCard title="Outstanding payments" description="Unpaid invoices by due date" href="/finance/invoices" className={className}>
      {items.length === 0 ? (
        <EmptyState compact icon={Wallet} title="Nothing outstanding" description="All issued invoices are fully paid." />
      ) : (
        <div className="divide-y divide-border/60">
          {items.map((i) => (
            <InvoiceRow key={i.id} i={i} today={today} />
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

export function UpcomingInvoicesSection({
  items,
  today,
  canCreate,
  className,
}: {
  items: (DashboardInvoiceItem & { reason: 'draft' | 'due_soon' })[];
  today: string;
  canCreate: boolean;
  className?: string;
}) {
  return (
    <WidgetCard title="Upcoming invoices" description="Drafts and invoices due in the next 14 days" href="/finance/invoices" className={className}>
      {items.length === 0 ? (
        <EmptyState
          compact
          icon={FileText}
          title="No upcoming invoices"
          action={canCreate ? <Link className="text-sm font-medium text-primary hover:underline" to="/finance/invoices/new">Create an invoice</Link> : undefined}
        />
      ) : (
        <div className="divide-y divide-border/60">
          {items.map((i) => (
            <InvoiceRow key={i.id} i={i} today={today} reason={i.reason} />
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Alerts ─────────────────────────────

const ALERT_VARIANT = { critical: 'danger', warning: 'warning', info: 'info' } as const;

export function AlertsSection({ items, className }: { items: DashboardAlert[]; className?: string }) {
  return (
    <WidgetCard title="Alerts" description={items.length ? pluralize(items.length, 'item') + ' need attention' : undefined} className={className}>
      {items.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg border border-success/25 bg-success/8 px-3.5 py-3 text-sm">
          <CircleCheck className="size-4 text-success" />
          <span>All clear — nothing needs your attention.</span>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((a) => (
            <Alert
              key={a.id}
              variant={ALERT_VARIANT[a.severity]}
              title={a.title}
              action={
                a.url ? (
                  <Link to={a.url} className="text-xs font-medium text-foreground underline-offset-2 hover:underline">
                    Review
                  </Link>
                ) : undefined
              }
            >
              {a.description}
            </Alert>
          ))}
        </div>
      )}
    </WidgetCard>
  );
}
