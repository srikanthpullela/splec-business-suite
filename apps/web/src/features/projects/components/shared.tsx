import type { ProjectHealthStatus, HealthIndicatorStatus } from '@splec/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export const HEALTH_META: Record<ProjectHealthStatus, { label: string; variant: BadgeVariant; stroke: string; text: string }> = {
  healthy: { label: 'Healthy', variant: 'success', stroke: 'stroke-success', text: 'text-success' },
  at_risk: { label: 'At risk', variant: 'warning', stroke: 'stroke-warning', text: 'text-warning' },
  critical: { label: 'Critical', variant: 'danger', stroke: 'stroke-destructive', text: 'text-destructive' },
};

export const INDICATOR_META: Record<HealthIndicatorStatus, { label: string; dot: string }> = {
  good: { label: 'Good', dot: 'bg-success' },
  warning: { label: 'Needs attention', dot: 'bg-warning' },
  critical: { label: 'Critical', dot: 'bg-destructive' },
  na: { label: 'Not applicable', dot: 'bg-muted-foreground/40' },
};

export function HealthBadge({ health, showScore = true, className }: { health: { score: number; status: ProjectHealthStatus }; showScore?: boolean; className?: string }) {
  const meta = HEALTH_META[health.status];
  return (
    <Badge variant={meta.variant} dot className={className} title={`Health score ${health.score}/100`}>
      {meta.label}
      {showScore && <span className="tabular-nums opacity-80">· {health.score}</span>}
    </Badge>
  );
}

/** Circular score gauge (0–100). */
export function HealthRing({ score, status, size = 112 }: { score: number; status: ProjectHealthStatus; size?: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const meta = HEALTH_META[status];
  return (
    <div className="relative inline-flex shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Health score ${score} out of 100, ${meta.label}`}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="stroke-muted" />
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" strokeLinecap="round" className={cn(meta.stroke, 'transition-[stroke-dashoffset] duration-700')} strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold tabular-nums leading-none">{score}</span>
        <span className={cn('mt-1 text-[11px] font-medium', meta.text)}>{meta.label}</span>
      </div>
    </div>
  );
}

export function ProgressBar({ value, className, tone = 'primary', label }: { value: number; className?: string; tone?: 'primary' | 'success' | 'warning' | 'danger'; label?: string }) {
  const toneCls = { primary: 'bg-primary', success: 'bg-success', warning: 'bg-warning', danger: 'bg-destructive' }[tone];
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? 'Progress'}>
      <div className={cn('h-full rounded-full transition-all', toneCls)} style={{ width: `${v}%` }} />
    </div>
  );
}
