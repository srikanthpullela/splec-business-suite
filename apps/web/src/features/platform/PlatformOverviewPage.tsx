import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { Activity, Building2, CalendarClock, TrendingDown, Users, Wallet } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { Database } from 'lucide-react';
import { formatBytes } from '@/lib/files';
import { UsageMeter } from '@/features/admin/subscription/UsageMeter';
import { StatusBadge } from '@/components/ui/badge';
import { formatCurrency, formatNumber } from '@/lib/utils';
import { usePlatformOverview } from './api';

const tooltipStyle = {
  background: 'var(--popover)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  fontSize: 12,
  color: 'var(--popover-foreground)',
};

export default function PlatformOverviewPage() {
  const q = usePlatformOverview();
  const d = q.data;
  const loading = q.isLoading;

  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const months = (d?.newTenantsByMonth ?? []).map((m) => ({ ...m, label: format(parseISO(`${m.month}-01`), 'MMM yy') }));
  const activeTenants = d?.tenants.byStatus.ACTIVE ?? 0;
  const trialTenants = d?.tenants.byStatus.TRIAL ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader title="Platform overview" description="Growth and health across all companies. Aggregates only — no company business data." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <StatCard label="Companies" icon={Building2} loading={loading} value={formatNumber(d?.tenants.total ?? 0)} />
        <StatCard label="Active" icon={Activity} loading={loading} value={formatNumber(activeTenants)} hint="Tenant status ACTIVE" />
        <StatCard label="On trial" icon={CalendarClock} loading={loading} value={formatNumber(trialTenants)} hint={`${d?.trialsExpiringIn7Days ?? 0} ending within 7 days`} />
        <StatCard label="MRR (estimate)" icon={Wallet} loading={loading} value={formatCurrency(d?.mrrEstimate.amount ?? 0, d?.mrrEstimate.currency ?? 'INR')} hint={d?.mrrEstimate.label} />
        <StatCard label="Churned" icon={TrendingDown} loading={loading} value={formatNumber(d?.churned ?? 0)} hint="Cancelled subscriptions" />
        <StatCard label="Users" icon={Users} loading={loading} value={formatNumber(d?.totalUsers ?? 0)} hint="All user accounts" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Database storage</CardTitle>
          <CardDescription>The whole database: every company&apos;s records and files. Neon&apos;s free plan holds 1 GB; set DATABASE_STORAGE_LIMIT_MB if the plan changes.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading || !d ? (
            <Skeleton className="h-10" />
          ) : (
            <UsageMeter
              label="Used"
              icon={Database}
              format={formatBytes}
              meter={{ used: d.database.used, limit: d.database.limit, note: `${formatBytes(d.database.files)} of it is uploaded files (documents, images, attachments) across all companies. Each company can store up to its own file limit.` }}
            />
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>New companies per month</CardTitle>
            <CardDescription>Last 12 months</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            {loading ? (
              <Skeleton className="h-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={months} margin={{ left: -16, right: 8 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" />
                  <ChartTooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--muted)' }} />
                  <Bar dataKey="count" name="New companies" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Subscriptions by plan</CardTitle>
            <CardDescription>All statuses</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            {loading ? (
              <Skeleton className="h-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={d?.subscriptions.byPlan ?? []} layout="vertical" margin={{ left: 16, right: 16 }}>
                  <CartesianGrid horizontal={false} stroke="var(--border)" />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" />
                  <YAxis type="category" dataKey="planName" tickLine={false} axisLine={false} fontSize={12} width={90} stroke="var(--muted-foreground)" />
                  <ChartTooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--muted)' }} />
                  <Bar dataKey="count" name="Subscriptions" fill="var(--chart-2)" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Companies by status</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {loading
              ? <Skeleton className="h-8 w-full" />
              : Object.entries(d?.tenants.byStatus ?? {}).map(([status, n]) => (
                  <div key={status} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                    <StatusBadge status={status} />
                    <span className="font-semibold tabular-nums">{n}</span>
                  </div>
                ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Subscriptions by status</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {loading
              ? <Skeleton className="h-8 w-full" />
              : Object.entries(d?.subscriptions.byStatus ?? {}).map(([status, n]) => (
                  <div key={status} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                    <StatusBadge status={status} />
                    <span className="font-semibold tabular-nums">{n}</span>
                  </div>
                ))}
          </CardContent>
        </Card>
      </div>
      <p className="text-xs text-muted-foreground">
        MRR is an estimate from list prices of active paid subscriptions (yearly plans ÷ 12). Online plan payments are not live yet, so this is not collected revenue.
      </p>
    </div>
  );
}
