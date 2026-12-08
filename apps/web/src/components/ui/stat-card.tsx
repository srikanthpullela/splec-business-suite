import type { ComponentType, ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Card } from './card';
import { Skeleton } from './skeleton';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  /** e.g. "+12%" — sign picked from `trend`. */
  delta?: ReactNode;
  trend?: 'up' | 'down' | 'flat';
  /** When true, a downward trend is good (e.g. expenses, overdue). */
  invertTrend?: boolean;
  hint?: ReactNode;
  loading?: boolean;
  /** Show an honest "unavailable" state instead of a value. */
  unavailable?: boolean;
  unavailableReason?: string;
  className?: string;
  onClick?: () => void;
}

export function StatCard({
  label,
  value,
  icon: Icon,
  delta,
  trend = 'flat',
  invertTrend,
  hint,
  loading,
  unavailable,
  unavailableReason = 'Not available yet',
  className,
  onClick,
}: StatCardProps) {
  const good = trend === 'flat' ? null : (trend === 'up') !== !!invertTrend;
  const TrendIcon = trend === 'up' ? ArrowUpRight : trend === 'down' ? ArrowDownRight : Minus;
  const Comp = onClick ? 'button' : 'div';
  return (
    <Card className={cn('relative overflow-hidden', onClick && 'transition-shadow hover:shadow-md', className)}>
      <Comp
        {...(onClick ? { type: 'button' as const, onClick } : {})}
        className="flex w-full flex-col gap-3 p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-muted-foreground">{label}</span>
          {Icon && (
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
              <Icon className="size-4" />
            </span>
          )}
        </div>
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-3.5 w-20" />
          </div>
        ) : unavailable ? (
          <div className="space-y-1">
            <span className="font-display text-2xl font-semibold tracking-tight text-muted-foreground/60">—</span>
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Info className="size-3.5" /> {unavailableReason}
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="font-display text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
            {(delta || hint) && (
              <div className="flex items-center gap-1.5 text-xs">
                {delta && (
                  <span
                    className={cn(
                      'inline-flex items-center gap-0.5 font-medium',
                      good === null ? 'text-muted-foreground' : good ? 'text-success' : 'text-destructive',
                    )}
                  >
                    <TrendIcon className="size-3.5" />
                    {delta}
                  </span>
                )}
                {hint && <span className="text-muted-foreground">{hint}</span>}
              </div>
            )}
          </div>
        )}
      </Comp>
    </Card>
  );
}

