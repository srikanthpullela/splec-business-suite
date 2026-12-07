import type { ComponentType } from 'react';
import type { UsageMeter as Meter } from '@splec/shared';
import { cn } from '@/lib/utils';

export function UsageMeter({ label, unit, meter, icon: Icon }: { label: string; unit?: string; meter: Meter; icon: ComponentType<{ className?: string }> }) {
  const pct = meter.limit ? Math.min(100, Math.round((meter.used / meter.limit) * 100)) : 0;
  const over = meter.limit !== null && meter.used > meter.limit;
  const near = !over && meter.limit !== null && pct >= 80;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-2 font-medium">
          <Icon className="size-4 text-muted-foreground" /> {label}
        </span>
        <span className={cn('tabular-nums', over ? 'text-destructive' : 'text-muted-foreground')}>
          {meter.used}
          {unit ? ` ${unit}` : ''} / {meter.limit === null ? 'Unlimited' : `${meter.limit}${unit ? ` ${unit}` : ''}`}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={meter.limit ?? undefined}
        aria-valuenow={meter.used}
      >
        <div
          className={cn('h-full rounded-full transition-all', over ? 'bg-destructive' : near ? 'bg-warning' : 'bg-primary')}
          style={{ width: meter.limit === null ? '100%' : `${Math.max(pct, meter.used > 0 ? 3 : 0)}%`, opacity: meter.limit === null ? 0.25 : 1 }}
        />
      </div>
      {meter.note && <p className="text-xs text-muted-foreground">{meter.note}</p>}
    </div>
  );
}
