import { useMemo, type ReactNode } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BurndownDayDto, VelocitySprintDto } from '@splec/shared';
import { formatDate } from '@/lib/utils';

export const CHART = {
  remaining: 'var(--chart-1)',
  ideal: 'var(--muted-foreground)',
  completed: 'var(--chart-2)',
  scope: 'var(--chart-4)',
  committed: 'color-mix(in oklab, var(--chart-5) 45%, transparent)',
  average: 'var(--chart-3)',
};

const axisProps = {
  stroke: 'var(--muted-foreground)',
  tick: { fill: 'var(--muted-foreground)', fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;
const gridProps = { stroke: 'var(--border)', strokeDasharray: '3 3', vertical: false } as const;

interface TooltipEntry {
  name?: string | number;
  value?: unknown;
  color?: string;
  dataKey?: unknown;
}

function ChartTooltip({
  active,
  payload,
  label,
  unit = 'pts',
}: {
  active?: boolean;
  payload?: readonly TooltipEntry[];
  label?: ReactNode;
  unit?: string;
}) {
  const rows = (payload ?? []).filter((p) => p.value !== null && p.value !== undefined);
  if (!active || !rows.length) return null;
  return (
    <div className="min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      {label !== undefined && label !== '' && <p className="mb-1.5 font-medium">{label}</p>}
      <div className="space-y-1">
        {rows.map((p, i) => (
          <div
            key={`${String(p.dataKey ?? p.name)}-${i}`}
            className="flex items-center justify-between gap-4"
          >
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: p.color }} />
              {p.name}
            </span>
            <span className="font-medium tabular-nums">
              {Number(p.value).toLocaleString('en-IN', { maximumFractionDigits: 1 })} {unit}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function LegendDot({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden
        className="h-0.5 w-3.5 rounded-full"
        style={
          dashed
            ? {
                backgroundImage: `linear-gradient(90deg, ${color} 50%, transparent 50%)`,
                backgroundSize: '4px 2px',
              }
            : { background: color }
        }
      />
      {label}
    </span>
  );
}

function useRows(days: BurndownDayDto[]) {
  return useMemo(() => days.map((d) => ({ ...d, label: formatDate(d.date, 'd MMM') })), [days]);
}

/** Label of the last day with actual values (today, for an active sprint) unless it is the last day shown. */
function lastActualLabel(rows: { label: string; remainingPoints: number | null }[]) {
  for (let i = rows.length - 1; i >= 0; i--)
    if (rows[i]!.remainingPoints !== null) return i < rows.length - 1 ? rows[i]!.label : null;
  return null;
}

export function BurndownChart({
  days,
  height = 280,
  markToday = false,
}: {
  days: BurndownDayDto[];
  height?: number;
  /** Draw a "Today" marker after the last day with actuals (active sprints). */
  markToday?: boolean;
}) {
  const rows = useRows(days);
  const today = markToday ? lastActualLabel(rows) : null;
  return (
    <div
      style={{ height }}
      role="img"
      aria-label="Burndown chart: remaining story points per day compared with the ideal line"
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={16} />
          <YAxis {...axisProps} width={36} allowDecimals={false} />
          <Tooltip
            content={(p) => (
              <ChartTooltip
                active={p.active}
                payload={p.payload as readonly TooltipEntry[]}
                label={p.label as ReactNode}
              />
            )}
          />
          {today && (
            <ReferenceLine
              x={today}
              stroke="var(--border)"
              strokeWidth={1.5}
              label={{
                value: 'Today',
                position: 'insideTopRight',
                fill: 'var(--muted-foreground)',
                fontSize: 11,
              }}
            />
          )}
          <Line
            type="linear"
            dataKey="idealPoints"
            name="Ideal"
            stroke={CHART.ideal}
            strokeDasharray="5 4"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            type="linear"
            dataKey="remainingPoints"
            name="Remaining"
            stroke={CHART.remaining}
            strokeWidth={2.25}
            dot={{ r: 2.5 }}
            activeDot={{ r: 4 }}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BurnupChart({ days, height = 280 }: { days: BurndownDayDto[]; height?: number }) {
  const rows = useRows(days);
  return (
    <div
      style={{ height }}
      role="img"
      aria-label="Burnup chart: completed story points per day compared with total scope"
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="burnupFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART.completed} stopOpacity={0.35} />
              <stop offset="100%" stopColor={CHART.completed} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={16} />
          <YAxis {...axisProps} width={36} allowDecimals={false} />
          <Tooltip
            content={(p) => (
              <ChartTooltip
                active={p.active}
                payload={p.payload as readonly TooltipEntry[]}
                label={p.label as ReactNode}
              />
            )}
          />
          <Line
            type="stepAfter"
            dataKey="scopePoints"
            name="Scope"
            stroke={CHART.scope}
            strokeWidth={2}
            dot={false}
            connectNulls={false}
          />
          <Area
            type="monotone"
            dataKey="completedPoints"
            name="Completed"
            stroke={CHART.completed}
            strokeWidth={2.25}
            fill="url(#burnupFill)"
            connectNulls={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Tiny sparkline-style burndown for summary cards. */
export function MiniBurndown({ days, height = 64 }: { days: BurndownDayDto[]; height?: number }) {
  const rows = useRows(days);
  return (
    <div style={{ height }} aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 4, right: 2, left: 2, bottom: 2 }}>
          <YAxis hide domain={[0, 'dataMax']} />
          <XAxis dataKey="label" hide />
          <Line
            type="linear"
            dataKey="idealPoints"
            stroke={CHART.ideal}
            strokeDasharray="4 3"
            strokeWidth={1.25}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            type="linear"
            dataKey="remainingPoints"
            stroke={CHART.remaining}
            strokeWidth={2}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function VelocityChart({
  sprints,
  average,
  height = 260,
}: {
  sprints: VelocitySprintDto[];
  average: number | null;
  height?: number;
}) {
  const rows = useMemo(
    () => sprints.map((s) => ({ name: s.name, committed: s.committedPoints, completed: s.completedPoints })),
    [sprints],
  );
  return (
    <div
      style={{ height }}
      role="img"
      aria-label={`Velocity chart: committed and completed points of the last ${sprints.length} sprints${average !== null ? `, average ${average} points` : ''}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 16, right: 12, left: 0, bottom: 0 }} barGap={3}>
          <CartesianGrid {...gridProps} />
          <XAxis
            dataKey="name"
            {...axisProps}
            interval={0}
            tickFormatter={(v: string) => (v.length > 14 ? `${v.slice(0, 13)}…` : v)}
          />
          <YAxis {...axisProps} width={36} allowDecimals={false} />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
            content={(p) => (
              <ChartTooltip
                active={p.active}
                payload={p.payload as readonly TooltipEntry[]}
                label={p.label as ReactNode}
              />
            )}
          />
          <Bar
            dataKey="committed"
            name="Committed"
            fill={CHART.committed}
            radius={[3, 3, 0, 0]}
            maxBarSize={28}
          />
          <Bar
            dataKey="completed"
            name="Completed"
            fill={CHART.completed}
            radius={[3, 3, 0, 0]}
            maxBarSize={28}
          />
          {average !== null && (
            <ReferenceLine
              y={average}
              stroke={CHART.average}
              strokeDasharray="6 4"
              strokeWidth={1.5}
              label={{
                value: `Avg ${average}`,
                position: 'insideTopLeft',
                fill: 'var(--muted-foreground)',
                fontSize: 11,
              }}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
