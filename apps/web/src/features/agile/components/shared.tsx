import { useEffect, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { ProjectDto, ReleaseDto, ReleaseStatus, SprintStatus } from '@splec/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Select } from '@/components/ui/select';
import { cn, formatDate } from '@/lib/utils';

const SPRINT_STATUS: Record<SprintStatus, { label: string; variant: BadgeVariant }> = {
  PLANNED: { label: 'Planned', variant: 'info' },
  ACTIVE: { label: 'Active', variant: 'default' },
  COMPLETED: { label: 'Completed', variant: 'success' },
};

const RELEASE_STATUS: Record<ReleaseStatus, { label: string; variant: BadgeVariant }> = {
  PLANNED: { label: 'Planned', variant: 'info' },
  IN_PROGRESS: { label: 'In progress', variant: 'default' },
  RELEASED: { label: 'Released', variant: 'success' },
  CANCELLED: { label: 'Cancelled', variant: 'neutral' },
};

export function SprintStatusBadge({ status, className }: { status: SprintStatus; className?: string }) {
  const s = SPRINT_STATUS[status];
  return (
    <Badge variant={s.variant} dot={status === 'ACTIVE'} className={className}>
      {s.label}
    </Badge>
  );
}

export function ReleaseStatusBadge({ status, className }: { status: ReleaseStatus; className?: string }) {
  const s = RELEASE_STATUS[status];
  return (
    <Badge variant={s.variant} dot={status === 'IN_PROGRESS'} className={className}>
      {s.label}
    </Badge>
  );
}

export function ProgressBar({
  value,
  tone = 'primary',
  label,
  className,
}: {
  value: number;
  tone?: 'primary' | 'success' | 'warning' | 'danger';
  label?: string;
  className?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  const color = {
    primary: 'bg-primary',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-destructive',
  }[tone];
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div
        className={cn('h-full rounded-full transition-[width] duration-500', color)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/** "1 Dec – 14 Dec 2026", "From 1 Dec 2026", "No dates set". */
export function formatRange(start: string | null, end: string | null): string {
  if (start && end) {
    const sameYear = start.slice(0, 4) === end.slice(0, 4);
    return `${formatDate(start, sameYear ? 'd MMM' : 'd MMM yyyy')} – ${formatDate(end, 'd MMM yyyy')}`;
  }
  if (start) return `From ${formatDate(start)}`;
  if (end) return `Until ${formatDate(end)}`;
  return 'No dates set';
}

export function daysLeftLabel(daysLeft: number | null): string | null {
  if (daysLeft === null) return null;
  if (daysLeft > 1) return `${daysLeft} days left`;
  if (daysLeft === 1) return '1 day left';
  if (daysLeft === 0) return 'Ends today';
  return `${Math.abs(daysLeft)} ${daysLeft === -1 ? 'day' : 'days'} overdue`;
}

/** Today (YYYY-MM-DD) in the company timezone — sprint dates are calendar days there. */
export function todayInZone(timeZone?: string | null): string {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function Points({ value, className }: { value: number | null; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex min-w-6 justify-center rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground',
        className,
      )}
      title={value === null ? 'Not estimated' : `${value} story points`}
    >
      {value ?? '–'}
    </span>
  );
}

export function Metric({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums tracking-tight">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * `?projectId=` synced project selection. Unless `allowAll`, falls back to the first active project the
 * user can see so the page is useful immediately (and the choice stays linkable).
 */
export function useProjectParam(
  projects: ProjectDto[] | undefined,
  { allowAll = false }: { allowAll?: boolean } = {},
) {
  const [sp, setSp] = useSearchParams();
  const projectId = sp.get('projectId') ?? '';
  const setProjectId = (id: string) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set('projectId', id);
        else n.delete('projectId');
        return n;
      },
      { replace: true },
    );
  useEffect(() => {
    if (allowAll || projectId || !projects?.length) return;
    setProjectId(
      (projects.find((p) => p.status !== 'COMPLETED' && p.status !== 'CANCELLED') ?? projects[0]!).id,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, projects, allowAll]);
  return { projectId, setProjectId, project: projects?.find((p) => p.id === projectId) };
}

export function ProjectSelect({
  projects,
  value,
  onChange,
  loading,
  allowAll,
  className,
}: {
  projects: ProjectDto[] | undefined;
  value: string;
  onChange: (id: string) => void;
  loading?: boolean;
  allowAll?: boolean;
  className?: string;
}) {
  return (
    <Select
      className={cn('sm:w-72', className)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={loading ? 'Loading projects…' : allowAll ? 'All projects' : 'Select a project'}
      options={(projects ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
      aria-label="Project"
    />
  );
}

export function TargetDate({ release }: { release: ReleaseDto }) {
  if (!release.targetDate) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={cn(
        'whitespace-nowrap text-sm',
        release.overdue ? 'font-medium text-destructive' : 'text-muted-foreground',
      )}
      title={release.overdue ? 'Target date has passed' : undefined}
    >
      {formatDate(release.targetDate)}
      {release.overdue && <span className="sr-only"> (overdue)</span>}
    </span>
  );
}

export function ReleaseProgress({ release }: { release: ReleaseDto }) {
  const { totalTasks, doneTasks, progress } = release.stats;
  return (
    <span className="flex min-w-32 flex-col gap-1">
      <ProgressBar
        value={progress}
        tone={progress >= 100 ? 'success' : 'primary'}
        label={`${release.name} progress`}
      />
      <span className="text-xs tabular-nums text-muted-foreground">
        {totalTasks ? `${doneTasks}/${totalTasks} tasks · ${progress}%` : 'No tasks yet'}
      </span>
    </span>
  );
}
