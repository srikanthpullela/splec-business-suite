import { useMemo } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Briefcase, Filter, ListChecks, TrendingUp, UserPlus, Users } from 'lucide-react';
import {
  enumLabel,
  type MonthlyCountPoint,
  type MonthlyFinancePoint,
  type PipelineStagePoint,
  type ProjectProfitabilityPoint,
  type StatusCount,
  type WeeklyTaskPoint,
  type WorkloadItem,
} from '@splec/shared';
import { EmptyState } from '@/components/ui/empty-state';
import { formatCompactCurrency, formatCurrency, formatNumber } from '@/lib/utils';
import { CHART_HEIGHT, ChartTooltip, LegendDot, WidgetCard, axisProps, gridProps } from './widget';

const C = {
  c1: 'var(--chart-1)',
  c2: 'var(--chart-2)',
  c3: 'var(--chart-3)',
  c4: 'var(--chart-4)',
  c5: 'var(--chart-5)',
  success: 'var(--success)',
  warning: 'var(--warning)',
  danger: 'var(--destructive)',
  muted: 'var(--muted-foreground)',
};

const PROJECT_STATUS_COLORS: Record<string, string> = {
  PLANNING: C.c5,
  NOT_STARTED: 'color-mix(in oklab, var(--muted-foreground) 45%, transparent)',
  IN_PROGRESS: C.c1,
  ON_HOLD: C.c3,
  AT_RISK: C.warning,
  DELAYED: C.danger,
  COMPLETED: C.success,
  CANCELLED: 'color-mix(in oklab, var(--muted-foreground) 25%, transparent)',
};

const cursor = { fill: 'var(--muted)', opacity: 0.6 };

const sum = (values: (string | number)[]) => values.reduce<number>((n, v) => n + Number(v || 0), 0);

// ───────────────────────────── Revenue & cash flow ─────────────────────────────

export function FinanceTrendChart({ data, currency, className }: { data: MonthlyFinancePoint[]; currency: string; className?: string }) {
  const rows = useMemo(
    () =>
      data.map((d) => ({
        label: d.label,
        invoiced: Number(d.invoiced),
        collected: Number(d.collected),
        expenses: Number(d.expenses),
        profit: Number(d.profit),
      })),
    [data],
  );
  const totals = {
    invoiced: sum(data.map((d) => d.invoiced)),
    collected: sum(data.map((d) => d.collected)),
    expenses: sum(data.map((d) => d.expenses)),
    profit: sum(data.map((d) => d.profit)),
  };
  const empty = rows.every((r) => !r.invoiced && !r.collected && !r.expenses);
  const money = (v: number) => formatCurrency(v, currency);
  return (
    <WidgetCard
      title="Revenue & cash flow"
      description="Last 12 months · profit is a cash-basis estimate (collected − expenses)"
      href="/finance/reports"
      hrefLabel="Reports"
      className={className}
    >
      {empty ? (
        <EmptyState compact icon={TrendingUp} title="No financial activity yet" description="Issue invoices, record payments and log expenses to see trends here." />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
            <LegendDot color={C.c1} label="Invoiced" value={formatCompactCurrency(totals.invoiced, currency)} />
            <LegendDot color={C.c2} label="Collected" value={formatCompactCurrency(totals.collected, currency)} />
            <LegendDot color={C.c4} label="Expenses" value={formatCompactCurrency(totals.expenses, currency)} />
            <LegendDot color={C.c3} label="Est. profit" value={formatCompactCurrency(totals.profit, currency)} />
          </div>
          <div style={{ height: CHART_HEIGHT }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barGap={2}>
                <defs>
                  <linearGradient id="profitFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={C.c3} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={C.c3} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={8} />
                <YAxis {...axisProps} width={64} tickFormatter={(v: number) => formatCompactCurrency(v, currency)} />
                <Tooltip cursor={cursor} content={(p) => <ChartTooltip active={p.active} payload={p.payload} label={p.label} format={money} />} />
                <Area type="monotone" dataKey="profit" name="Est. profit" stroke={C.c3} strokeWidth={2} fill="url(#profitFill)" />
                <Bar dataKey="invoiced" name="Invoiced" fill={C.c1} radius={[3, 3, 0, 0]} maxBarSize={14} />
                <Bar dataKey="collected" name="Collected" fill={C.c2} radius={[3, 3, 0, 0]} maxBarSize={14} />
                <Bar dataKey="expenses" name="Expenses" fill={C.c4} radius={[3, 3, 0, 0]} maxBarSize={14} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Project status donut ─────────────────────────────

export function ProjectStatusChart({ data, className }: { data: StatusCount[]; className?: string }) {
  const total = sum(data.map((d) => d.count));
  return (
    <WidgetCard title="Project status" description={`${formatNumber(total)} project${total === 1 ? '' : 's'}`} href="/projects" className={className}>
      {total === 0 ? (
        <EmptyState compact icon={Briefcase} title="No projects yet" description="Projects you create will be broken down by status here." />
      ) : (
        <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col xl:flex-row">
          <div className="relative size-44 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip content={(p) => <ChartTooltip active={p.active} payload={p.payload} format={(v) => formatNumber(v)} />} />
                <Pie data={data.map((d) => ({ ...d, label: enumLabel(d.status) }))} dataKey="count" nameKey="label" innerRadius="68%" outerRadius="100%" paddingAngle={2} stroke="none">
                  {data.map((d) => (
                    <Cell key={d.status} fill={PROJECT_STATUS_COLORS[d.status] ?? C.muted} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-semibold tabular-nums">{formatNumber(total)}</span>
              <span className="text-[11px] text-muted-foreground">projects</span>
            </div>
          </div>
          <div className="grid w-full min-w-0 gap-1.5">
            {data.map((d) => (
              <LegendDot key={d.status} color={PROJECT_STATUS_COLORS[d.status] ?? C.muted} label={enumLabel(d.status)} value={formatNumber(d.count)} />
            ))}
          </div>
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Task completion trend ─────────────────────────────

export function TaskTrendChart({ data, className }: { data: WeeklyTaskPoint[]; className?: string }) {
  const created = sum(data.map((d) => d.created));
  const completed = sum(data.map((d) => d.completed));
  return (
    <WidgetCard title="Task completion trend" description="Created vs completed, last 8 weeks" href="/tasks" className={className}>
      {created + completed === 0 ? (
        <EmptyState compact icon={ListChecks} title="No task activity yet" description="Weekly created and completed tasks will appear here." />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1">
            <LegendDot color={C.c5} label="Created" value={formatNumber(created)} />
            <LegendDot color={C.c2} label="Completed" value={formatNumber(completed)} />
          </div>
          <div style={{ height: CHART_HEIGHT - 20 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="label" {...axisProps} />
                <YAxis {...axisProps} width={32} allowDecimals={false} />
                <Tooltip content={(p) => <ChartTooltip active={p.active} payload={p.payload} label={p.label ? `Week of ${p.label}` : undefined} />} />
                <Line type="monotone" dataKey="created" name="Created" stroke={C.c5} strokeWidth={2} dot={{ r: 2.5 }} activeDot={{ r: 4 }} />
                <Line type="monotone" dataKey="completed" name="Completed" stroke={C.c2} strokeWidth={2} dot={{ r: 2.5 }} activeDot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Employee workload ─────────────────────────────

export function WorkloadChart({ data, className }: { data: WorkloadItem[]; className?: string }) {
  const rows = data.map((w) => ({ name: w.name, onTrack: Math.max(0, w.openTasks - w.overdueTasks), overdue: w.overdueTasks, hours: w.estimatedHours }));
  return (
    <WidgetCard title="Employee workload" description="Open tasks per person (top 10)" href="/tasks" className={className}>
      {rows.length === 0 ? (
        <EmptyState compact icon={Users} title="No assigned work" description="Assign tasks to teammates to see how work is distributed." />
      ) : (
        <div style={{ height: Math.max(160, rows.length * 32 + 30) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barSize={14}>
              <CartesianGrid {...gridProps} horizontal={false} vertical />
              <XAxis type="number" {...axisProps} allowDecimals={false} />
              <YAxis type="category" dataKey="name" {...axisProps} width={110} tickFormatter={(v: string) => (v.length > 16 ? `${v.slice(0, 15)}…` : v)} />
              <Tooltip cursor={cursor} content={(p) => <ChartTooltip active={p.active} payload={p.payload} label={p.label} />} />
              <Bar dataKey="onTrack" name="Open" stackId="t" fill={C.c1} />
              <Bar dataKey="overdue" name="Overdue" stackId="t" fill={C.danger} radius={[0, 3, 3, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Client acquisition ─────────────────────────────

export function ClientAcquisitionChart({ data, className }: { data: MonthlyCountPoint[]; className?: string }) {
  const total = sum(data.map((d) => d.count));
  return (
    <WidgetCard title="Client acquisition" description={`${formatNumber(total)} new client${total === 1 ? '' : 's'} in 12 months`} href="/crm/clients" className={className}>
      {total === 0 ? (
        <EmptyState compact icon={UserPlus} title="No new clients yet" description="Clients added or converted from leads are counted per month." />
      ) : (
        <div style={{ height: CHART_HEIGHT - 20 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={8} />
              <YAxis {...axisProps} width={28} allowDecimals={false} />
              <Tooltip cursor={cursor} content={(p) => <ChartTooltip active={p.active} payload={p.payload} label={p.label} />} />
              <Bar dataKey="count" name="New clients" fill={C.c2} radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Lead pipeline ─────────────────────────────

export function LeadPipelineChart({ data, currency, className }: { data: PipelineStagePoint[]; currency: string; className?: string }) {
  const total = sum(data.map((d) => d.count));
  const value = sum(data.map((d) => d.value));
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <WidgetCard
      title="Lead pipeline"
      description={total ? `${formatNumber(total)} open lead${total === 1 ? '' : 's'} · ${formatCompactCurrency(value, currency)} potential` : 'Open leads by stage'}
      href="/crm/leads"
      className={className}
    >
      {total === 0 ? (
        <EmptyState compact icon={Filter} title="Pipeline is empty" description="Add leads to track them through your sales stages." />
      ) : (
        <div className="space-y-2.5">
          {data.map((s) => (
            <div key={s.stageId} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-3 text-xs">
              <span className="truncate text-muted-foreground" title={s.name}>
                {s.name}
              </span>
              <div className="relative h-6 overflow-hidden rounded-md bg-muted">
                <div
                  className="absolute inset-y-0 left-0 rounded-md transition-[width] duration-500"
                  style={{ width: `${Math.max(s.count ? 6 : 0, (s.count / max) * 100)}%`, background: s.color ?? C.c1, opacity: 0.85 }}
                />
                <span className="relative z-10 flex h-full items-center px-2 font-medium tabular-nums">{formatNumber(s.count)}</span>
              </div>
              <span className="w-16 text-right font-medium tabular-nums">{Number(s.value) ? formatCompactCurrency(s.value, currency) : '—'}</span>
            </div>
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

// ───────────────────────────── Project profitability ─────────────────────────────

export function ProjectProfitabilityChart({ data, currency, className }: { data: ProjectProfitabilityPoint[]; currency: string; className?: string }) {
  const rows = data.map((p) => ({
    label: p.code,
    name: p.name,
    contract: Number(p.contractValue),
    invoiced: Number(p.invoiced),
    expenses: Number(p.expenses),
  }));
  const empty = rows.every((r) => !r.contract && !r.invoiced && !r.expenses);
  const money = (v: number) => formatCurrency(v, currency);
  return (
    <WidgetCard title="Project profitability" description="Contract value and invoicing vs expenses (top 8)" href="/projects" className={className}>
      {empty ? (
        <EmptyState compact icon={BarChart3} title="No project financials yet" description="Set contract values, invoice projects and tag expenses to compare profitability." />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1">
            <LegendDot color={C.c1} label="Contract value" />
            <LegendDot color={C.c5} label="Invoiced" />
            <LegendDot color={C.c4} label="Expenses" />
          </div>
          <div style={{ height: CHART_HEIGHT - 20 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barGap={2}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="label" {...axisProps} />
                <YAxis {...axisProps} width={64} tickFormatter={(v: number) => formatCompactCurrency(v, currency)} />
                <Tooltip
                  cursor={cursor}
                  content={(p) => {
                    const row = p.payload?.[0]?.payload as { name?: string } | undefined;
                    return <ChartTooltip active={p.active} payload={p.payload} label={row?.name ? `${p.label} · ${row.name}` : p.label} format={money} />;
                  }}
                />
                <Bar dataKey="contract" name="Contract value" fill={C.c1} radius={[3, 3, 0, 0]} maxBarSize={16} />
                <Bar dataKey="invoiced" name="Invoiced" fill={C.c5} radius={[3, 3, 0, 0]} maxBarSize={16} />
                <Bar dataKey="expenses" name="Expenses" fill={C.c4} radius={[3, 3, 0, 0]} maxBarSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </WidgetCard>
  );
}
