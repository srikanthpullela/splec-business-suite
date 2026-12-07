import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { Banknote, Building2, CalendarClock, ChartLine, Percent, Plus, Target, Trophy } from 'lucide-react';
import { enumLabel, type CrmAnalyticsDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { useAuth, useSession } from '@/lib/auth';
import { cn, formatCompactCurrency, formatCurrency, formatDate, formatNumber } from '@/lib/utils';
import { useCrmAnalytics } from './api';
import { StageBadge, followUpState } from './components/shared';

const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
const tooltipStyle = {
  contentStyle: { background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--popover-foreground)' },
  labelStyle: { color: 'var(--muted-foreground)' },
  cursor: { fill: 'var(--muted)', opacity: 0.4 },
};

function monthLabel(key: string) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
}

export default function CrmOverviewPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const canLeads = can('leads.view');

  if (!canLeads) {
    return (
      <div className="space-y-6">
        <PageHeader title="CRM" description="Pipeline overview, follow-ups and sales performance." />
        <EmptyState
          icon={Building2}
          title="Pipeline analytics need lead access"
          description="You can still browse client accounts."
          action={<Button onClick={() => navigate('/crm/clients')}>Go to clients</Button>}
        />
      </div>
    );
  }
  return <Overview />;
}

function Overview() {
  const session = useSession();
  const { can } = useAuth();
  const currency = session.tenant?.currency ?? 'INR';
  const q = useCrmAnalytics();
  const a = q.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="CRM"
        description="Pipeline overview, follow-ups and sales performance."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/crm/leads">Open pipeline</Link>
            </Button>
            {can('leads.create') && (
              <Button asChild>
                <Link to="/crm/leads?new=1">
                  <Plus /> New lead
                </Link>
              </Button>
            )}
          </>
        }
      />

      {q.error && !a ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard loading={!a} label="Open leads" icon={Target} value={formatNumber(a?.totals.open)} hint={a ? `${formatNumber(a.totals.won)} won · ${formatNumber(a.totals.lost)} lost` : undefined} />
            <StatCard loading={!a} label="Pipeline value" icon={Banknote} value={formatCompactCurrency(a?.totals.pipelineValue, currency)} hint="Budget of open leads" />
            <StatCard loading={!a} label="Conversion rate" icon={Percent} value={a ? `${a.totals.conversionRate}%` : '—'} hint="Won ÷ closed leads" />
            <StatCard
              loading={!a}
              label="Won this month"
              icon={Trophy}
              value={formatNumber(a?.totals.wonThisMonth)}
              hint={a ? formatCompactCurrency(a.totals.wonValueThisMonth, currency) : undefined}
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <ChartCard title="Pipeline value by stage" description="Total budget of leads in each stage" loading={!a} empty={!!a && a.byStage.every((s) => s.count === 0)}>
              {a && <StageChart data={a} currency={currency} />}
            </ChartCard>
            <ChartCard title="Leads by source" description="Where your leads come from and how many were won" loading={!a} empty={!!a && a.bySource.length === 0}>
              {a && <SourceChart data={a} />}
            </ChartCard>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <ChartCard className="lg:col-span-2" title="Won deals" description="Last 6 months" loading={!a} empty={!!a && a.wonByMonth.every((m) => m.count === 0)}>
              {a && <WonChart data={a} currency={currency} />}
            </ChartCard>
            <Card>
              <CardHeader>
                <CardTitle>Top sales reps</CardTitle>
                <CardDescription>By deals won</CardDescription>
              </CardHeader>
              <CardContent>
                {!a ? (
                  <ListSkeleton />
                ) : a.byAssignee.length === 0 ? (
                  <EmptyState compact icon={Trophy} title="No assigned leads yet" />
                ) : (
                  <ol className="space-y-3">
                    {a.byAssignee.slice(0, 6).map((r, i) => (
                      <li key={r.member?.membershipId ?? `none-${i}`} className="flex items-center gap-3 text-sm">
                        <Avatar name={r.member?.name ?? 'Unassigned'} src={r.member?.avatarUrl} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{r.member?.name ?? 'Unassigned'}</p>
                          <p className="text-xs text-muted-foreground">
                            {r.won} won · {r.open} open
                          </p>
                        </div>
                        <span className="text-xs font-medium tabular-nums">{formatCompactCurrency(r.wonValue, currency)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="size-4 text-muted-foreground" /> Follow-ups due
              </CardTitle>
              <CardDescription>Overdue and next 7 days</CardDescription>
            </CardHeader>
            <CardContent>
              {!a ? (
                <ListSkeleton />
              ) : a.followUpsDue.length === 0 ? (
                <EmptyState compact icon={CalendarClock} title="You’re all caught up" description="No follow-ups due in the next 7 days." />
              ) : (
                <ul className="divide-y">
                  {a.followUpsDue.map((l) => {
                    const st = followUpState(l.followUpAt);
                    return (
                      <li key={l.id}>
                        <Link to={`/crm/leads/${l.id}`} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 text-sm hover:bg-muted/50">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{l.title}</p>
                            <p className="truncate text-xs text-muted-foreground">{l.companyName ? `${l.contactName} · ${l.companyName}` : l.contactName}</p>
                          </div>
                          <StageBadge stage={l.stage} className="hidden sm:inline-flex" />
                          <span className={cn('w-28 shrink-0 text-right text-xs', st === 'overdue' ? 'font-medium text-destructive' : st === 'today' ? 'font-medium text-warning' : 'text-muted-foreground')}>
                            {st === 'overdue' ? 'Overdue · ' : ''}
                            {formatDate(l.followUpAt, 'd MMM, h:mm a')}
                          </span>
                          {l.assignedTo && <Avatar name={l.assignedTo.name} src={l.assignedTo.avatarUrl} size="xs" />}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function ChartCard({
  title,
  description,
  loading,
  empty,
  className,
  children,
}: {
  title: string;
  description: string;
  loading: boolean;
  empty: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? <Skeleton className="h-64" /> : empty ? <EmptyState compact icon={ChartLine} title="Not enough data yet" description="Charts fill in as you add and close leads." /> : <div className="h-64">{children}</div>}
      </CardContent>
    </Card>
  );
}

function StageChart({ data, currency }: { data: CrmAnalyticsDto; currency: string }) {
  const rows = data.byStage.map((s) => ({ name: s.name, value: Number(s.value), count: s.count, color: s.color ?? 'var(--chart-1)' }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={11} interval={0} angle={-20} textAnchor="end" height={48} stroke="var(--muted-foreground)" />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={64} stroke="var(--muted-foreground)" tickFormatter={(v: number) => formatCompactCurrency(v, currency)} />
        <ChartTooltip
          {...tooltipStyle}
          formatter={(v, _n, item) => [`${formatCurrency(Number(v), currency)} · ${(item?.payload as { count: number }).count} leads`, 'Value']}
        />
        <Bar dataKey="value" radius={[4, 4, 0, 0]}>
          {rows.map((r) => (
            <Cell key={r.name} fill={r.color} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function SourceChart({ data }: { data: CrmAnalyticsDto }) {
  const rows = data.bySource.map((s) => ({ name: enumLabel(s.source), count: s.count, won: s.won }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }}>
        <CartesianGrid horizontal={false} stroke="var(--border)" />
        <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" />
        <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} fontSize={11} width={96} stroke="var(--muted-foreground)" />
        <ChartTooltip {...tooltipStyle} />
        <Bar dataKey="count" name="Leads" fill={CHART_COLORS[0]} radius={[0, 4, 4, 0]} />
        <Bar dataKey="won" name="Won" fill={CHART_COLORS[1]} radius={[0, 4, 4, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function WonChart({ data, currency }: { data: CrmAnalyticsDto; currency: string }) {
  const rows = data.wonByMonth.map((m) => ({ month: monthLabel(m.month), count: m.count, value: Number(m.value) }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" />
        <YAxis yAxisId="count" allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} width={32} stroke="var(--muted-foreground)" />
        <YAxis yAxisId="value" orientation="right" tickLine={false} axisLine={false} fontSize={11} width={64} stroke="var(--muted-foreground)" tickFormatter={(v: number) => formatCompactCurrency(v, currency)} />
        <ChartTooltip
          {...tooltipStyle}
          cursor={{ stroke: 'var(--border)' }}
          formatter={(v, name) => (name === 'Value' ? [formatCurrency(Number(v), currency), name] : [v, name])}
        />
        <Line yAxisId="count" type="monotone" dataKey="count" name="Deals won" stroke={CHART_COLORS[0]} strokeWidth={2} dot={{ r: 3 }} />
        <Line yAxisId="value" type="monotone" dataKey="value" name="Value" stroke={CHART_COLORS[1]} strokeWidth={2} strokeDasharray="4 3" dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}
