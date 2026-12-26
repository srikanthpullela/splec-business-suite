import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { LayoutGrid, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_DASHBOARD_LAYOUT, widgetAllowed, type DashboardSummaryDto, type DashboardWidgetId } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth, useSession } from '@/lib/auth';
import { cn, formatDate, formatRelative } from '@/lib/utils';
import { useDashboardLayout, useDashboardSummary, useSaveDashboardLayout } from './api';
import {
  ClientAcquisitionChart,
  FinanceTrendChart,
  LeadPipelineChart,
  ProjectProfitabilityChart,
  ProjectStatusChart,
  TaskTrendChart,
  WorkloadChart,
} from './components/charts';
import { CustomizeDialog } from './components/CustomizeDialog';
import { KpiGrid, KpiGridSkeleton, WidgetSkeleton } from './components/KpiGrid';
import { OnboardingCard, QuickActionsCard, onboardingSteps } from './components/Onboarding';
import {
  ActiveProjectsSection,
  AlertsSection,
  MyTasksSection,
  OutstandingPaymentsSection,
  OverdueProjectsSection,
  RecentActivitySection,
  RecentlyCompletedSection,
  TeamWorkloadSection,
  UpcomingDeadlinesSection,
  UpcomingInvoicesSection,
} from './components/sections';
import { PERIOD_OPTIONS, isIsoDate, presetRange, todayIn, type PeriodPreset } from './period';
import { WhereDashboardCard } from '../integrations/where/WhereDashboardCard';

type Span = 'full' | 'wide' | 'half' | 'third';

const SPAN: Record<Span, string> = {
  full: 'md:col-span-2 lg:col-span-12',
  wide: 'md:col-span-2 lg:col-span-8',
  half: 'md:col-span-1 lg:col-span-6',
  third: 'md:col-span-1 lg:col-span-4',
};

const WIDGET_SPAN: Record<DashboardWidgetId, Span> = {
  onboarding: 'full',
  kpis: 'full',
  'quick-actions': 'third',
  alerts: 'third',
  'finance-trend': 'wide',
  'project-status': 'third',
  'task-trend': 'half',
  'employee-workload': 'half',
  'client-acquisition': 'half',
  'lead-pipeline': 'half',
  'project-profitability': 'wide',
  'active-projects': 'wide',
  'upcoming-deadlines': 'third',
  'overdue-projects': 'half',
  'my-tasks': 'half',
  'recently-completed': 'half',
  'team-workload': 'half',
  'recent-activity': 'third',
  'outstanding-payments': 'half',
  'upcoming-invoices': 'half',
};

function greeting(timeZone: string | undefined) {
  let hour = new Date().getHours();
  try {
    hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  } catch {
    /* fall back to browser time */
  }
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

type Can = ReturnType<typeof useAuth>['can'];

export default function DashboardPage() {
  const session = useSession();
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const tz = session.tenant?.timezone;
  const today = todayIn(tz);

  const rawPeriod = sp.get('period');
  const preset: PeriodPreset = PERIOD_OPTIONS.some((o) => o.value === rawPeriod) ? (rawPeriod as PeriodPreset) : 'month';
  const customFrom = sp.get('from');
  const customTo = sp.get('to');
  const range = useMemo(() => {
    if (preset === 'custom' && isIsoDate(customFrom) && isIsoDate(customTo) && customFrom <= customTo) return { from: customFrom, to: customTo };
    return presetRange(preset === 'custom' ? 'month' : preset, today);
  }, [preset, customFrom, customTo, today]);

  const summary = useDashboardSummary(range);
  const layoutQuery = useDashboardLayout();
  const saveLayout = useSaveDashboardLayout();
  const layout = layoutQuery.data ?? DEFAULT_DASHBOARD_LAYOUT;
  const data = summary.data;

  const periodLabel =
    preset === 'custom'
      ? `${formatDate(range.from, 'd MMM')} – ${formatDate(range.to, 'd MMM yyyy')}`
      : (PERIOD_OPTIONS.find((o) => o.value === preset)?.label ?? '');

  const setPeriod = (value: PeriodPreset) =>
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === 'month') next.delete('period');
        else next.set('period', value);
        if (value === 'custom') {
          next.set('from', range.from);
          next.set('to', range.to);
        } else {
          next.delete('from');
          next.delete('to');
        }
        return next;
      },
      { replace: true },
    );

  const setCustom = (key: 'from' | 'to', value: string) => {
    if (!isIsoDate(value)) return;
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('period', 'custom');
        next.set('from', key === 'from' ? value : range.from);
        next.set('to', key === 'to' ? value : range.to);
        return next;
      },
      { replace: true },
    );
  };

  const hideWidget = (id: DashboardWidgetId) =>
    saveLayout.mutate(
      { widgets: layout.widgets.map((w) => (w.id === id ? { ...w, visible: false } : w)) },
      {
        onSuccess: () => toast.success('Hidden from your dashboard', { description: 'Bring it back any time from Customize.' }),
        onError: (err) => toast.error("Couldn't update your dashboard", { description: apiErrorMessage(err) }),
      },
    );

  const visible = layout.widgets.filter((w) => w.visible && widgetAllowed(w.id, session.permissions)).map((w) => w.id);
  const companyName = data?.companyName || session.tenant?.name || '';

  return (
    <>
      <PageHeader
        title={`${greeting(tz)}, ${session.user.firstName}`}
        description={
          <>
            {companyName && <span className="font-medium text-foreground">{companyName}</span>}
            {companyName && ' · '}
            {formatDate(today, 'EEEE, d MMMM yyyy')}
          </>
        }
        actions={
          <>
            <div className="w-40">
              <Select aria-label="Dashboard period" value={preset} onChange={(e) => setPeriod(e.target.value as PeriodPreset)} options={PERIOD_OPTIONS} />
            </div>
            {preset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <Input type="date" aria-label="From date" className="w-36" value={range.from} max={range.to} onChange={(e) => setCustom('from', e.target.value)} />
                <span className="text-muted-foreground">–</span>
                <Input type="date" aria-label="To date" className="w-36" value={range.to} min={range.from} onChange={(e) => setCustom('to', e.target.value)} />
              </div>
            )}
            <Tooltip content={data ? `Updated ${formatRelative(data.generatedAt)}` : 'Refresh'}>
              <Button variant="outline" size="icon" onClick={() => void summary.refetch()} aria-label="Refresh dashboard" disabled={summary.isFetching}>
                <RefreshCw className={cn(summary.isFetching && 'animate-spin')} />
              </Button>
            </Tooltip>
            <Button variant="outline" onClick={() => setCustomizeOpen(true)}>
              <LayoutGrid /> Customize
            </Button>
          </>
        }
      />

      {can('integrations.view') && <WhereDashboardCard />}

      {!data && summary.isLoading ? (
        <DashboardSkeleton />
      ) : !data ? (
        <Card>
          <ErrorState error={summary.error} onRetry={() => void summary.refetch()} title="Couldn't load your dashboard" />
        </Card>
      ) : (
        <>
          {summary.error && (
            <Alert
              variant="warning"
              className="mb-4"
              title="Showing the last loaded data"
              action={
                <Button size="sm" variant="outline" onClick={() => void summary.refetch()}>
                  Retry
                </Button>
              }
            >
              {apiErrorMessage(summary.error)}
            </Alert>
          )}
          <div
            className={cn(
              'grid grid-flow-row-dense grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-12',
              summary.isPlaceholderData && 'opacity-70 transition-opacity',
            )}
          >
            {visible.map((id) => {
              const node = renderWidget(id, data, { today, periodLabel, can, hide: () => hideWidget(id) });
              return node ? (
                <div key={id} className={cn('min-w-0', SPAN[WIDGET_SPAN[id]])}>
                  {node}
                </div>
              ) : null;
            })}
          </div>
          {visible.length === 0 && (
            <Card className="p-10 text-center text-sm text-muted-foreground">
              All widgets are hidden.{' '}
              <button type="button" className="font-medium text-primary hover:underline" onClick={() => setCustomizeOpen(true)}>
                Customize your dashboard
              </button>
            </Card>
          )}
        </>
      )}

      <CustomizeDialog open={customizeOpen} onOpenChange={setCustomizeOpen} layout={layout} />
    </>
  );
}

function renderWidget(id: DashboardWidgetId, d: DashboardSummaryDto, ctx: { today: string; periodLabel: string; can: Can; hide: () => void }): ReactNode {
  const { charts: c, sections: s } = d;
  const { today } = ctx;
  const cls = 'h-full';
  switch (id) {
    case 'onboarding':
      return onboardingSteps(d.onboarding, ctx.can).some((x) => !x.done) ? <OnboardingCard data={d.onboarding} onDismiss={ctx.hide} /> : null;
    case 'kpis':
      return <KpiGrid kpis={d.kpis} currency={d.currency} periodLabel={ctx.periodLabel} />;
    case 'quick-actions':
      return <QuickActionsCard className={cls} />;
    case 'alerts':
      return <AlertsSection items={s.alerts} className={cls} />;
    case 'finance-trend':
      return c.monthlyFinance && <FinanceTrendChart data={c.monthlyFinance} currency={d.currency} className={cls} />;
    case 'project-status':
      return c.projectStatusDistribution && <ProjectStatusChart data={c.projectStatusDistribution} className={cls} />;
    case 'task-trend':
      return c.taskCompletionTrend && <TaskTrendChart data={c.taskCompletionTrend} className={cls} />;
    case 'employee-workload':
      return c.employeeWorkload && <WorkloadChart data={c.employeeWorkload} className={cls} />;
    case 'client-acquisition':
      return c.clientAcquisition && <ClientAcquisitionChart data={c.clientAcquisition} className={cls} />;
    case 'lead-pipeline':
      return c.leadPipeline && <LeadPipelineChart data={c.leadPipeline} currency={d.currency} className={cls} />;
    case 'project-profitability':
      return c.projectProfitability && <ProjectProfitabilityChart data={c.projectProfitability} currency={d.currency} className={cls} />;
    case 'active-projects':
      return s.activeProjects && <ActiveProjectsSection items={s.activeProjects} today={today} canCreate={ctx.can('projects.create')} className={cls} />;
    case 'upcoming-deadlines':
      return <UpcomingDeadlinesSection items={s.upcomingDeadlines} today={today} className={cls} />;
    case 'overdue-projects':
      return s.overdueProjects && <OverdueProjectsSection items={s.overdueProjects} today={today} className={cls} />;
    case 'my-tasks':
      return s.myTasks && <MyTasksSection items={s.myTasks} today={today} className={cls} />;
    case 'recently-completed':
      return s.recentlyCompletedTasks && <RecentlyCompletedSection items={s.recentlyCompletedTasks} today={today} className={cls} />;
    case 'team-workload':
      return s.teamWorkload && <TeamWorkloadSection items={s.teamWorkload} className={cls} />;
    case 'recent-activity':
      return s.recentActivity && <RecentActivitySection data={s.recentActivity} className={cls} />;
    case 'outstanding-payments':
      return s.outstandingPayments && <OutstandingPaymentsSection items={s.outstandingPayments} today={today} className={cls} />;
    case 'upcoming-invoices':
      return (
        s.upcomingInvoices && (
          <UpcomingInvoicesSection items={s.upcomingInvoices} today={today} canCreate={ctx.can('invoices.create')} className={cls} />
        )
      );
    default:
      return null;
  }
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
      <KpiGridSkeleton />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-12">
        <WidgetSkeleton className="md:col-span-2 lg:col-span-8" rows={6} />
        <WidgetSkeleton className="lg:col-span-4" rows={6} />
        <WidgetSkeleton className="lg:col-span-6" />
        <WidgetSkeleton className="lg:col-span-6" />
      </div>
    </div>
  );
}
