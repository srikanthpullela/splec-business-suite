import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export function WidgetCard({
  title,
  description,
  href,
  hrefLabel = 'View all',
  action,
  className,
  contentClassName,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  href?: string;
  hrefLabel?: string;
  action?: ReactNode;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <Card className={cn('flex min-w-0 flex-col', className)}>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription className="text-[13px]">{description}</CardDescription>}
        </div>
        {action ??
          (href && (
            <Link
              to={href}
              className="inline-flex shrink-0 items-center gap-1 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2"
            >
              {hrefLabel} <ArrowRight className="size-3.5" />
            </Link>
          ))}
      </CardHeader>
      <CardContent className={cn('flex-1', contentClassName)}>{children}</CardContent>
    </Card>
  );
}

export function ProgressBar({
  value,
  tone = 'primary',
  className,
  label,
}: {
  value: number;
  tone?: 'primary' | 'success' | 'warning' | 'danger';
  className?: string;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  const color = { primary: 'bg-primary', success: 'bg-success', warning: 'bg-warning', danger: 'bg-destructive' }[tone];
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div className={cn('h-full rounded-full transition-[width] duration-500', color)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Clickable row inside section cards. */
export function RowLink({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <Link
      to={to}
      className={cn('-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent focus-visible:outline-2', className)}
    >
      {children}
    </Link>
  );
}

export interface TooltipEntry {
  name?: string | number;
  value?: unknown;
  color?: string;
  dataKey?: unknown;
  payload?: unknown;
}

/** Recharts tooltip styled with theme tokens (dark-mode aware). */
export function ChartTooltip({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: readonly TooltipEntry[];
  label?: ReactNode;
  format?: (value: number, entry: TooltipEntry) => ReactNode;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      {label !== undefined && label !== '' && <p className="mb-1.5 font-medium">{label}</p>}
      <div className="space-y-1">
        {payload.map((p, i) => (
          <div key={`${String(p.dataKey ?? p.name)}-${i}`} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: p.color }} />
              {p.name}
            </span>
            <span className="font-medium tabular-nums">{format ? format(Number(p.value ?? 0), p) : String(p.value ?? '')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function LegendDot({ color, label, value }: { color: string; label: ReactNode; value?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span className="size-2.5 shrink-0 rounded-sm" style={{ background: color }} />
      <span className="truncate text-muted-foreground">{label}</span>
      {value !== undefined && <span className="ml-auto pl-2 font-medium tabular-nums text-foreground">{value}</span>}
    </div>
  );
}

export const axisProps = {
  stroke: 'var(--muted-foreground)',
  tick: { fill: 'var(--muted-foreground)', fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

export const gridProps = { stroke: 'var(--border)', strokeDasharray: '3 3', vertical: false } as const;

export const CHART_HEIGHT = 260;
