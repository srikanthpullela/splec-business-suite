import { useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownToLine, CircleDollarSign, Clock, Coins, Wallet } from 'lucide-react';
import {
  TIME_REPORT_GROUPS,
  formatDuration,
  minutesToHours,
  weekStartOf,
  type TimeReportDto,
  type TimeReportGroupBy,
  type TimeReportRowDto,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/lib/auth';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { useMemberOptions } from '@/features/projects/api';
import { useTimeReport } from '../api';
import {
  REPORT_PRESETS,
  downloadCsv,
  hoursLabel,
  isIsoDate,
  percent,
  reportPresetRange,
  useCompanyTimezone,
  useToday,
  type ReportPreset,
} from '../utils';
import { ProjectSelect } from './ProjectTaskSelect';

const GROUP_LABEL: Record<TimeReportGroupBy, string> = {
  project: 'Project',
  member: 'Person',
  task: 'Task',
  client: 'Client',
};
const tooltipStyle = { background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8 };

/** Reports: hours by project / person / task / client, billable split, estimate vs actual and utilization. */
export function ReportsTab() {
  const { can } = useAuth();
  const viewAll = can('time.view_all');
  const tz = useCompanyTimezone();
  const today = useToday(tz);
  const [sp, setSp] = useSearchParams();
  const preset = (
    REPORT_PRESETS.some((p) => p.value === sp.get('period')) ? sp.get('period') : 'this_month'
  ) as ReportPreset;
  const range = reportPresetRange(preset, today);
  const customFrom = sp.get('from');
  const customTo = sp.get('to');
  const from = preset === 'custom' && isIsoDate(customFrom) ? customFrom : range.from;
  const to = preset === 'custom' && isIsoDate(customTo) ? customTo : range.to;
  const groups = TIME_REPORT_GROUPS.filter((g) => viewAll || g !== 'member');
  const groupBy = (groups as readonly string[]).includes(sp.get('group') ?? '')
    ? (sp.get('group') as TimeReportGroupBy)
    : 'project';
  const projectId = sp.get('project') ?? undefined;
  const memberId = viewAll ? (sp.get('member') ?? undefined) : undefined;
  const valid = from <= to;
  const q = useTimeReport({ from, to, groupBy, projectId, memberId }, valid);
  const r = q.data;

  const set = (patch: Record<string, string | undefined>) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v) n.set(k, v);
          else n.delete(k);
        }
        return n;
      },
      { replace: true },
    );

  const money = (v: string | null | undefined) => formatCurrency(v, r?.currency ?? 'INR');

  const exportCsv = (d: TimeReportDto) =>
    downloadCsv(
      `time-by-${d.groupBy}-${d.from}-to-${d.to}.csv`,
      [
        GROUP_LABEL[d.groupBy],
        'Details',
        'Hours',
        'Billable hours',
        'Non-billable hours',
        ...(d.amountsVisible ? [`Billable amount (${d.currency})`, `Cost (${d.currency})`] : []),
        'Estimate (h)',
        'Actual (h)',
      ],
      [
        ...d.rows.map((row) => [
          row.label,
          row.sublabel,
          minutesToHours(row.minutes),
          minutesToHours(row.billableMinutes),
          minutesToHours(row.nonBillableMinutes),
          ...(d.amountsVisible ? [row.billableAmount, row.cost] : []),
          row.estimateHours,
          row.actualHours,
        ]),
        [
          'Total',
          null,
          minutesToHours(d.totals.minutes),
          minutesToHours(d.totals.billableMinutes),
          minutesToHours(d.totals.nonBillableMinutes),
          ...(d.amountsVisible ? [d.totals.billableAmount, d.totals.cost] : []),
          null,
          null,
        ],
      ],
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-40">
          <Select
            aria-label="Period"
            value={preset}
            onChange={(e) => set({ period: e.target.value === 'this_month' ? undefined : e.target.value })}
            options={REPORT_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
          />
        </div>
        {preset === 'custom' && (
          <>
            <Input
              aria-label="From"
              type="date"
              className="w-40"
              value={from}
              max={to}
              onChange={(e) => set({ from: e.target.value || undefined })}
            />
            <Input
              aria-label="To"
              type="date"
              className="w-40"
              value={to}
              min={from}
              onChange={(e) => set({ to: e.target.value || undefined })}
            />
          </>
        )}
        <div className="w-40">
          <Select
            aria-label="Group by"
            value={groupBy}
            onChange={(e) => set({ group: e.target.value === 'project' ? undefined : e.target.value })}
            options={groups.map((g) => ({ value: g, label: `By ${GROUP_LABEL[g].toLowerCase()}` }))}
          />
        </div>
        <div className="w-52">
          <ProjectSelect
            aria-label="Project"
            value={projectId ?? ''}
            placeholder="All projects"
            onValueChange={(id) => set({ project: id || undefined })}
          />
        </div>
        {viewAll && <MemberFilter value={memberId ?? ''} onChange={(m) => set({ member: m || undefined })} />}
        <div className="ml-auto">
          <Button variant="outline" onClick={() => r && exportCsv(r)} disabled={!r?.rows.length}>
            <ArrowDownToLine /> Export CSV
          </Button>
        </div>
      </div>

      {!valid ? (
        <Alert variant="warning">The start date must be on or before the end date.</Alert>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {formatDate(from)} – {formatDate(to)}
            {r?.scope === 'own' && ' · your time only'}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Logged"
              icon={Clock}
              loading={!r}
              value={formatDuration(r?.totals.minutes ?? 0)}
              hint={
                r
                  ? `${r.rows.length} ${GROUP_LABEL[r.groupBy].toLowerCase()}${r.rows.length === 1 ? '' : 's'}`
                  : undefined
              }
            />
            <StatCard
              label="Billable"
              icon={Coins}
              loading={!r}
              value={formatDuration(r?.totals.billableMinutes ?? 0)}
              hint={
                r?.totals.minutes
                  ? `${percent(r.totals.billableMinutes, r.totals.minutes)}% of logged time`
                  : 'No time logged'
              }
            />
            <StatCard
              label="Billable amount"
              icon={CircleDollarSign}
              loading={!r}
              unavailable={!!r && !r.amountsVisible}
              unavailableReason="Needs finance or people access (rates are confidential)"
              value={money(r?.totals.billableAmount)}
              hint="Billable hours × billable rates"
            />
            <StatCard
              label="Cost"
              icon={Wallet}
              loading={!r}
              unavailable={!!r && !r.amountsVisible}
              unavailableReason="Needs finance or people access (rates are confidential)"
              value={money(r?.totals.cost)}
              hint="All hours × cost rates"
            />
          </div>

          {r && r.warnings.length > 0 && (
            <Alert variant="warning" title="Worth knowing">
              <ul className="list-disc space-y-0.5 pl-4">
                {r.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Alert>
          )}

          <div className="grid gap-6 xl:grid-cols-3">
            <ChartCard
              title={`Hours by ${GROUP_LABEL[groupBy].toLowerCase()}`}
              className="xl:col-span-2"
              loading={!r}
              empty={!!r && !r.rows.length && 'No time logged in this period.'}
            >
              {r && <GroupChart rows={r.rows} />}
            </ChartCard>
            <ChartCard
              title="Billable vs non-billable"
              loading={!r}
              empty={!!r && !r.totals.minutes && 'No time logged in this period.'}
            >
              {r && (
                <BillableDonut
                  billable={r.totals.billableMinutes}
                  nonBillable={r.totals.nonBillableMinutes}
                />
              )}
            </ChartCard>
          </div>

          <ChartCard
            title="Daily hours"
            loading={!r}
            empty={!!r && !r.totals.minutes && 'No time logged in this period.'}
          >
            {r && <DailyChart report={r} />}
          </ChartCard>

          {r && <BreakdownTable report={r} money={money} />}
          {r && (r.groupBy === 'project' || r.groupBy === 'task') && (
            <EstimateVsActual rows={r.rows} groupBy={r.groupBy} />
          )}
          {r?.utilization && <Utilization report={r} />}
        </>
      )}
    </div>
  );
}

function MemberFilter({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { options } = useMemberOptions();
  return (
    <div className="w-48">
      <Select
        aria-label="Person"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Everyone"
        options={options.map((o) => ({ value: o.membershipId, label: o.name }))}
      />
    </div>
  );
}

function ChartCard({
  title,
  children,
  className,
  loading,
  empty,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  loading?: boolean;
  empty?: string | false;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-64 w-full" />
        ) : empty ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{empty}</p>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}

const truncateLabel = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function GroupChart({ rows }: { rows: TimeReportRowDto[] }) {
  const data = rows
    .slice(0, 10)
    .map((r) => ({
      name: truncateLabel(r.label),
      billable: minutesToHours(r.billableMinutes),
      nonBillable: minutesToHours(r.nonBillableMinutes),
    }));
  return (
    <>
      <ResponsiveContainer width="100%" height={Math.max(220, data.length * 38)}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
          <XAxis
            type="number"
            tick={{ fontSize: 12 }}
            stroke="var(--muted-foreground)"
            unit="h"
            allowDecimals={false}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={170}
            tick={{ fontSize: 12 }}
            stroke="var(--muted-foreground)"
          />
          <RTooltip formatter={(v) => `${Number(v)}h`} contentStyle={tooltipStyle} />
          <Legend />
          <Bar dataKey="billable" name="Billable" stackId="h" fill="var(--chart-1)" />
          <Bar
            dataKey="nonBillable"
            name="Non-billable"
            stackId="h"
            fill="var(--chart-3)"
            radius={[0, 4, 4, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
      {rows.length > 10 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Top 10 of {rows.length} — see the table below for everything.
        </p>
      )}
    </>
  );
}

function BillableDonut({ billable, nonBillable }: { billable: number; nonBillable: number }) {
  const data = [
    { name: 'Billable', value: minutesToHours(billable), color: 'var(--chart-1)' },
    { name: 'Non-billable', value: minutesToHours(nonBillable), color: 'var(--chart-3)' },
  ];
  const share = percent(billable, billable + nonBillable);
  return (
    <div className="relative">
      <ResponsiveContainer width="100%" height={260}>
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius={62}
            outerRadius={96}
            paddingAngle={2}
            stroke="none"
          >
            {data.map((d) => (
              <Cell key={d.name} fill={d.color} />
            ))}
          </Pie>
          <RTooltip formatter={(v) => `${Number(v)}h`} contentStyle={tooltipStyle} />
          <Legend />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-x-0 top-[104px] text-center">
        <div className="text-2xl font-semibold tabular-nums">{share ?? 0}%</div>
        <div className="text-xs text-muted-foreground">billable</div>
      </div>
    </div>
  );
}

function DailyChart({ report }: { report: TimeReportDto }) {
  const weekly = report.daily.length > 62;
  const data = useMemo(() => {
    if (!weekly)
      return report.daily.map((d) => ({
        label: formatDate(d.date, 'd MMM'),
        billable: minutesToHours(d.billableMinutes),
        nonBillable: minutesToHours(d.minutes - d.billableMinutes),
      }));
    const weeks = new Map<string, { label: string; billable: number; nonBillable: number }>();
    for (const d of report.daily) {
      const w = weekStartOf(d.date);
      const cur = weeks.get(w) ?? { label: `w/c ${formatDate(w, 'd MMM')}`, billable: 0, nonBillable: 0 };
      cur.billable += d.billableMinutes;
      cur.nonBillable += d.minutes - d.billableMinutes;
      weeks.set(w, cur);
    }
    return [...weeks.values()].map((w) => ({
      ...w,
      billable: minutesToHours(w.billable),
      nonBillable: minutesToHours(w.nonBillable),
    }));
  }, [report.daily, weekly]);
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis
          dataKey="label"
          tick={{ fontSize: 11 }}
          stroke="var(--muted-foreground)"
          interval="preserveStartEnd"
          minTickGap={12}
        />
        <YAxis
          tick={{ fontSize: 12 }}
          stroke="var(--muted-foreground)"
          unit="h"
          width={44}
          allowDecimals={false}
        />
        <RTooltip formatter={(v) => `${Number(v)}h`} contentStyle={tooltipStyle} />
        <Legend />
        <Bar
          dataKey="billable"
          name={weekly ? 'Billable (weekly)' : 'Billable'}
          stackId="d"
          fill="var(--chart-1)"
        />
        <Bar
          dataKey="nonBillable"
          name="Non-billable"
          stackId="d"
          fill="var(--chart-3)"
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

function BreakdownTable({
  report: r,
  money,
}: {
  report: TimeReportDto;
  money: (v: string | null) => string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Breakdown by {GROUP_LABEL[r.groupBy].toLowerCase()}</CardTitle>
      </CardHeader>
      <CardContent>
        {!r.rows.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No time logged in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{GROUP_LABEL[r.groupBy]}</TableHead>
                  <TableHead className="text-right">Hours</TableHead>
                  <TableHead className="text-right">Billable</TableHead>
                  <TableHead className="text-right">Non-billable</TableHead>
                  {r.amountsVisible && <TableHead className="text-right">Billable amount</TableHead>}
                  {r.amountsVisible && <TableHead className="text-right">Cost</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="max-w-80">
                      <div
                        className={cn(
                          'truncate font-medium',
                          row.key === 'none' && 'italic text-muted-foreground',
                        )}
                      >
                        {row.label}
                      </div>
                      {row.sublabel && (
                        <div className="truncate text-xs text-muted-foreground">{row.sublabel}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatDuration(row.minutes)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatDuration(row.billableMinutes)}
                      <span className="ml-1 text-xs text-muted-foreground">
                        {percent(row.billableMinutes, row.minutes) ?? 0}%
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatDuration(row.nonBillableMinutes)}
                    </TableCell>
                    {r.amountsVisible && (
                      <TableCell className="text-right tabular-nums">{money(row.billableAmount)}</TableCell>
                    )}
                    {r.amountsVisible && (
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {money(row.cost)}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                <TableRow className="font-semibold">
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatDuration(r.totals.minutes)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatDuration(r.totals.billableMinutes)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatDuration(r.totals.nonBillableMinutes)}
                  </TableCell>
                  {r.amountsVisible && (
                    <TableCell className="text-right tabular-nums">
                      {money(r.totals.billableAmount)}
                    </TableCell>
                  )}
                  {r.amountsVisible && (
                    <TableCell className="text-right tabular-nums">{money(r.totals.cost)}</TableCell>
                  )}
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function EstimateVsActual({ rows, groupBy }: { rows: TimeReportRowDto[]; groupBy: 'project' | 'task' }) {
  const items = rows
    .filter((r) => r.key !== 'none' && r.estimateHours !== null && Number(r.estimateHours) > 0)
    .map((r) => {
      const estimate = Number(r.estimateHours);
      const actual = Number(r.actualHours ?? 0);
      return {
        ...r,
        estimate,
        actual,
        variance: actual - estimate,
        used: Math.round((actual / estimate) * 100),
      };
    })
    .sort((a, b) => b.used - a.used);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Estimate vs actual</CardTitle>
        <p className="text-sm text-muted-foreground">
          All-time totals for the {groupBy === 'project' ? 'projects’ tasks' : 'tasks'} in this report —
          actuals come from logged time.
        </p>
      </CardHeader>
      <CardContent>
        {!items.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No estimates yet. Add estimates to{' '}
            {groupBy === 'project' ? 'tasks in these projects' : 'these tasks'} to compare them with logged
            time.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{GROUP_LABEL[groupBy]}</TableHead>
                  <TableHead className="text-right">Estimate</TableHead>
                  <TableHead className="text-right">Actual</TableHead>
                  <TableHead className="w-48">Used</TableHead>
                  <TableHead className="text-right">Variance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((r) => {
                  const tone = r.used > 100 ? 'destructive' : r.used >= 90 ? 'warning' : 'success';
                  return (
                    <TableRow key={r.key}>
                      <TableCell className="max-w-80">
                        <div className="truncate font-medium">{r.label}</div>
                        {r.sublabel && (
                          <div className="truncate text-xs text-muted-foreground">{r.sublabel}</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{r.estimate}h</TableCell>
                      <TableCell className="text-right tabular-nums">{r.actual}h</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className={cn(
                                'h-full rounded-full',
                                tone === 'destructive'
                                  ? 'bg-destructive'
                                  : tone === 'warning'
                                    ? 'bg-warning'
                                    : 'bg-success',
                              )}
                              style={{ width: `${Math.min(100, r.used)}%` }}
                            />
                          </div>
                          <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">
                            {r.used}%
                          </span>
                        </div>
                      </TableCell>
                      <TableCell
                        className={cn(
                          'text-right font-medium tabular-nums',
                          tone === 'destructive'
                            ? 'text-destructive'
                            : tone === 'warning'
                              ? 'text-warning'
                              : 'text-success',
                        )}
                      >
                        {r.variance > 0 ? '+' : ''}
                        {Math.round(r.variance * 100) / 100}h
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Utilization({ report: r }: { report: TimeReportDto }) {
  const rows = r.utilization ?? [];
  const exportCsv = () =>
    downloadCsv(
      `utilization-${r.from}-to-${r.to}.csv`,
      ['Person', 'Email', 'Logged hours', 'Billable hours', 'Capacity hours', 'Utilization %', 'Billable %'],
      rows.map((u) => [
        u.member.name,
        u.member.email,
        minutesToHours(u.minutes),
        minutesToHours(u.billableMinutes),
        u.capacityMinutes === null ? null : minutesToHours(u.capacityMinutes),
        u.utilizationPercent,
        u.billablePercent,
      ]),
    );
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Utilization</CardTitle>
          <p className="text-sm text-muted-foreground">
            Logged hours against each person’s weekly capacity, prorated over the weekdays in this period.
          </p>
        </div>
        {rows.length > 0 && (
          <Button variant="ghost" size="sm" onClick={exportCsv} aria-label="Export utilization as CSV">
            <ArrowDownToLine /> CSV
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {r.utilizationNote && (
          <Alert variant="info" title="Context, not a score">
            {r.utilizationNote} Time off, meetings and untracked work aren’t reflected here.
          </Alert>
        )}
        {!rows.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No time logged in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Person</TableHead>
                  <TableHead className="text-right">Logged</TableHead>
                  <TableHead className="text-right">Capacity</TableHead>
                  <TableHead className="w-56">Utilization</TableHead>
                  <TableHead className="text-right">Billable share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((u) => (
                  <TableRow key={u.member.membershipId}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Avatar name={u.member.name} src={u.member.avatarUrl} size="xs" />
                        <span className="truncate font-medium">{u.member.name}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{hoursLabel(u.minutes)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {u.capacityMinutes === null ? 'Not set' : hoursLabel(u.capacityMinutes)}
                    </TableCell>
                    <TableCell>
                      {u.utilizationPercent === null ? (
                        <span className="text-xs text-muted-foreground">No capacity configured</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary/70"
                              style={{ width: `${Math.min(100, u.utilizationPercent)}%` }}
                            />
                          </div>
                          <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">
                            {u.utilizationPercent}%
                          </span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {u.billablePercent === null ? '—' : `${u.billablePercent}%`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
