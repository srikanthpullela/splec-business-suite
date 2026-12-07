import type { ReactNode } from 'react';
import { CalendarDays, Flag, Users, Wallet } from 'lucide-react';
import { enumLabel, type ProjectDetailDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Avatar, AvatarGroup } from '@/components/ui/avatar';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn, formatCurrency, formatDate, pluralize } from '@/lib/utils';
import { useProjectMilestones } from '../api';
import { HealthRing, INDICATOR_META, ProgressBar } from './shared';

const DAY = 86_400_000;

export function OverviewTab({ project: p, onTab }: { project: ProjectDetailDto; onTab: (tab: string) => void }) {
  const milestones = useProjectMilestones(p.id);
  const upcoming = (milestones.data ?? []).filter((m) => m.status !== 'COMPLETED').sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')).slice(0, 5);
  const budget = p.budget ? Number(p.budget) : null;
  const spent = Number(p.spent);
  const used = budget ? (spent / budget) * 100 : null;
  const today = new Date().toISOString().slice(0, 10);
  const closed = p.status === 'COMPLETED' || p.status === 'CANCELLED';
  const daysLeft = p.dueDate ? Math.round((Date.parse(p.dueDate) - Date.parse(today)) / DAY) : null;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Project health</CardTitle>
          <CardDescription>Computed from tasks, milestones, deadlines, budget, bugs and workload. Updated live.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
            <HealthRing score={p.health.score} status={p.health.status} />
            <ul className="flex-1 divide-y">
              {p.health.indicators.map((i) => (
                <li key={i.key} className="flex items-start gap-3 py-2">
                  <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', INDICATOR_META[i.status].dot)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{i.label}</span>
                      <span className="text-xs tabular-nums text-muted-foreground" title={`Weight ${i.weight}`}>
                        {i.score === null ? 'n/a' : `${i.score}/100`}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{i.detail}</p>
                  </div>
                  <span className="sr-only">{INDICATOR_META[i.status].label}</span>
                </li>
              ))}
            </ul>
          </div>
          {p.health.warnings.length > 0 && (
            <Alert variant={p.health.status === 'critical' ? 'danger' : 'warning'} title={`${pluralize(p.health.warnings.length, 'warning')}`}>
              <ul className="list-disc space-y-0.5 pl-4">
                {p.health.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Alert>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Progress</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-3xl font-semibold tabular-nums">{p.progress}%</span>
              <span className="text-xs text-muted-foreground">
                {p.taskCounts.done} of {pluralize(p.taskCounts.total, 'task')} done
              </span>
            </div>
            <ProgressBar value={p.progress} tone={p.status === 'COMPLETED' ? 'success' : 'primary'} />
            <dl className="grid grid-cols-3 gap-2 text-center">
              <Stat label="Open" value={p.taskCounts.open} />
              <Stat label="Overdue" value={p.taskCounts.overdue} danger={p.taskCounts.overdue > 0} />
              <Stat label="Milestones" value={`${p.milestoneCounts.completed}/${p.milestoneCounts.total}`} />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Wallet className="size-4 text-muted-foreground" /> Budget
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {budget ? (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="font-semibold tabular-nums">{formatCurrency(spent, p.currency)}</span>
                  <span className="text-xs text-muted-foreground">of {formatCurrency(budget, p.currency)}</span>
                </div>
                <ProgressBar value={used ?? 0} tone={(used ?? 0) > 100 ? 'danger' : (used ?? 0) >= 90 ? 'warning' : 'success'} label="Budget used" />
                <p className="text-xs text-muted-foreground">{Math.round(used ?? 0)}% used · from approved & paid expenses</p>
              </>
            ) : (
              <p className="text-muted-foreground">No budget set{spent > 0 ? ` · ${formatCurrency(spent, p.currency)} spent` : ''}.</p>
            )}
            <div className="flex justify-between border-t pt-2 text-xs">
              <span className="text-muted-foreground">Contract value</span>
              <span className="font-medium tabular-nums">{p.contractValue ? formatCurrency(p.contractValue, p.currency) : '—'}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Billing</span>
              <span>{enumLabel(p.billingType)}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <CalendarDays className="size-4 text-muted-foreground" /> Key dates
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="space-y-2 text-sm">
            <Row label="Start">{p.startDate ? formatDate(p.startDate) : '—'}</Row>
            <Row label="Due">
              {p.dueDate ? (
                <span className={cn(!closed && daysLeft !== null && daysLeft < 0 && 'font-medium text-destructive')}>
                  {formatDate(p.dueDate)}
                  {!closed && daysLeft !== null && <span className="ml-1 text-xs text-muted-foreground">({daysLeft < 0 ? `${-daysLeft}d overdue` : daysLeft === 0 ? 'today' : `${daysLeft}d left`})</span>}
                </span>
              ) : (
                '—'
              )}
            </Row>
            {p.completedAt && <Row label="Completed">{formatDate(p.completedAt)}</Row>}
            <Row label="Client">{p.client?.name ?? 'Internal'}</Row>
            <Row label="Priority">
              <StatusBadge status={p.priority} />
            </Row>
            {p.category && <Row label="Category">{p.category}</Row>}
          </dl>
          {p.tags.length > 0 && <p className="mt-3 text-xs text-muted-foreground">{p.tags.map((t) => `#${t}`).join('  ')}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Users className="size-4 text-muted-foreground" /> Team
          </CardTitle>
          <Button size="sm" variant="ghost" onClick={() => onTab('team')}>
            Manage
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {p.manager && (
            <div className="flex items-center gap-3">
              <Avatar name={p.manager.name} src={p.manager.avatarUrl} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{p.manager.name}</p>
                <p className="text-xs text-muted-foreground">Project manager</p>
              </div>
            </div>
          )}
          <div className="flex items-center justify-between">
            <AvatarGroup people={p.members.map((m) => ({ id: m.membershipId, name: m.member.name, avatarUrl: m.member.avatarUrl }))} max={7} />
            <span className="text-xs text-muted-foreground">{pluralize(p.members.length, 'member')}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Flag className="size-4 text-muted-foreground" /> Upcoming milestones
          </CardTitle>
          <Button size="sm" variant="ghost" onClick={() => onTab('milestones')}>
            View all
          </Button>
        </CardHeader>
        <CardContent>
          {milestones.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open milestones.</p>
          ) : (
            <ul className="space-y-2">
              {upcoming.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate">{m.name}</span>
                  <span className={cn('shrink-0 text-xs tabular-nums', m.overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>{m.dueDate ? formatDate(m.dueDate, 'd MMM') : 'No date'}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, danger }: { label: string; value: number | string; danger?: boolean }) {
  return (
    <div className="rounded-lg bg-subtle px-2 py-1.5">
      <dd className={cn('text-base font-semibold tabular-nums', danger && 'text-destructive')}>{value}</dd>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
