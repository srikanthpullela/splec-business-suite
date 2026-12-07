import type { ComponentType } from 'react';
import {
  BookOpen,
  Bug,
  ChevronDown,
  ChevronsDown,
  ChevronsUp,
  ChevronUp,
  Equal,
  LifeBuoy,
  Rocket,
  Sparkles,
  SquareCheck,
  Zap,
} from 'lucide-react';
import {
  BUG_SEVERITIES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TYPES,
  enumLabel,
  type BugSeverity,
  type MemberRef,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
} from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { StatusBadge } from '@/components/ui/badge';
import type { SelectOption } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { cn, formatDate } from '@/lib/utils';

type Icon = ComponentType<{ className?: string }>;

export const TASK_TYPE_META: Record<TaskType, { label: string; icon: Icon; className: string }> = {
  TASK: { label: 'Task', icon: SquareCheck, className: 'text-sky-600 dark:text-sky-400' },
  BUG: { label: 'Bug', icon: Bug, className: 'text-red-600 dark:text-red-400' },
  STORY: { label: 'Story', icon: BookOpen, className: 'text-emerald-600 dark:text-emerald-400' },
  EPIC: { label: 'Epic', icon: Zap, className: 'text-violet-600 dark:text-violet-400' },
  FEATURE: { label: 'Feature', icon: Sparkles, className: 'text-indigo-600 dark:text-indigo-400' },
  IMPROVEMENT: { label: 'Improvement', icon: Rocket, className: 'text-teal-600 dark:text-teal-400' },
  SUPPORT: { label: 'Support', icon: LifeBuoy, className: 'text-amber-600 dark:text-amber-400' },
};

export const PRIORITY_META: Record<TaskPriority, { label: string; icon: Icon; className: string; rank: number }> = {
  HIGHEST: { label: 'Highest', icon: ChevronsUp, className: 'text-red-600 dark:text-red-400', rank: 5 },
  HIGH: { label: 'High', icon: ChevronUp, className: 'text-orange-600 dark:text-orange-400', rank: 4 },
  MEDIUM: { label: 'Medium', icon: Equal, className: 'text-amber-600 dark:text-amber-400', rank: 3 },
  LOW: { label: 'Low', icon: ChevronDown, className: 'text-sky-600 dark:text-sky-400', rank: 2 },
  LOWEST: { label: 'Lowest', icon: ChevronsDown, className: 'text-slate-500', rank: 1 },
};

export const STATUS_LABEL: Record<TaskStatus, string> = {
  BACKLOG: 'Backlog',
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  CODE_REVIEW: 'Code review',
  TESTING: 'Testing',
  BLOCKED: 'Blocked',
  DONE: 'Done',
};

/** Accent colour of each Kanban column (dot + top border). */
export const STATUS_ACCENT: Record<TaskStatus, string> = {
  BACKLOG: 'bg-slate-400',
  TODO: 'bg-slate-500',
  IN_PROGRESS: 'bg-primary',
  CODE_REVIEW: 'bg-violet-500',
  TESTING: 'bg-sky-500',
  BLOCKED: 'bg-destructive',
  DONE: 'bg-success',
};

export const statusOptions: SelectOption[] = TASK_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }));
export const typeOptions: SelectOption[] = TASK_TYPES.map((t) => ({ value: t, label: TASK_TYPE_META[t].label }));
export const priorityOptions: SelectOption[] = [...TASK_PRIORITIES].reverse().map((p) => ({ value: p, label: PRIORITY_META[p].label }));
export const severityOptions: SelectOption[] = BUG_SEVERITIES.map((s) => ({ value: s, label: enumLabel(s) }));

export function TaskTypeIcon({ type, className, withTooltip = true }: { type: TaskType; className?: string; withTooltip?: boolean }) {
  const meta = TASK_TYPE_META[type];
  const icon = <meta.icon aria-label={meta.label} className={cn('size-4 shrink-0', meta.className, className)} />;
  return withTooltip ? (
    <Tooltip content={meta.label}>
      <span className="inline-flex">{icon}</span>
    </Tooltip>
  ) : (
    icon
  );
}

export function PriorityIcon({ priority, withLabel, className }: { priority: TaskPriority; withLabel?: boolean; className?: string }) {
  const meta = PRIORITY_META[priority];
  const icon = <meta.icon aria-label={`${meta.label} priority`} className={cn('size-4 shrink-0', meta.className, className)} />;
  if (withLabel)
    return (
      <span className="inline-flex items-center gap-1.5 text-sm">
        {icon}
        {meta.label}
      </span>
    );
  return (
    <Tooltip content={`${meta.label} priority`}>
      <span className="inline-flex">{icon}</span>
    </Tooltip>
  );
}

export function TaskStatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  return <StatusBadge status={status} label={STATUS_LABEL[status]} className={className} />;
}

export function SeverityBadge({ severity }: { severity: BugSeverity | null }) {
  if (!severity) return <span className="text-muted-foreground">—</span>;
  return <StatusBadge status={severity} />;
}

export function AssigneeAvatar({ member, size = 'sm' }: { member: MemberRef | null; size?: 'xs' | 'sm' | 'md' }) {
  if (!member)
    return (
      <Tooltip content="Unassigned">
        <span className={cn('inline-flex items-center justify-center rounded-full border border-dashed text-muted-foreground', size === 'xs' ? 'size-5' : size === 'sm' ? 'size-6' : 'size-8')} aria-label="Unassigned" />
      </Tooltip>
    );
  return (
    <Tooltip content={member.name}>
      <span className="inline-flex">
        <Avatar name={member.name} src={member.avatarUrl} size={size} />
      </span>
    </Tooltip>
  );
}

export function DueDate({ date, overdue, done, className }: { date: string | null; overdue?: boolean; done?: boolean; className?: string }) {
  if (!date) return <span className={cn('text-muted-foreground', className)}>—</span>;
  return (
    <span className={cn('whitespace-nowrap tabular-nums', overdue && !done ? 'font-medium text-destructive' : 'text-muted-foreground', className)} title={overdue && !done ? 'Overdue' : undefined}>
      {formatDate(date, 'd MMM')}
    </span>
  );
}

export function MemberCell({ member, empty = 'Unassigned' }: { member: MemberRef | null; empty?: string }) {
  if (!member) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={member.name} src={member.avatarUrl} size="xs" />
      <span className="truncate">{member.name}</span>
    </span>
  );
}

/** "" → null for optional selects / numeric inputs registered with react-hook-form. */
export const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

export function parseLabels(text: string): string[] {
  return [...new Set(text.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 20);
}
