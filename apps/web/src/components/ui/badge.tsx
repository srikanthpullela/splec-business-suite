import type { HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { enumLabel } from '@splec/shared';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs font-medium leading-4 [&_svg]:size-3',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary-soft text-primary-soft-foreground',
        primary: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        outline: 'border-border bg-transparent text-foreground',
        neutral: 'border-transparent bg-muted text-muted-foreground',
        success: 'border-transparent bg-success/12 text-success dark:bg-success/18',
        warning: 'border-transparent bg-warning/14 text-[color-mix(in_oklab,var(--warning)_80%,black)] dark:bg-warning/18 dark:text-warning',
        danger: 'border-transparent bg-destructive/10 text-destructive dark:bg-destructive/18',
        info: 'border-transparent bg-info/12 text-info dark:bg-info/18',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  dot?: boolean;
}

export function Badge({ className, variant, dot, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** Colour mapping for common enum values across modules. Unknown values fall back to neutral. */
const STATUS_VARIANTS: Record<string, BadgeVariant> = {
  // generic
  ACTIVE: 'success',
  INACTIVE: 'neutral',
  PENDING: 'warning',
  ARCHIVED: 'neutral',
  // projects / milestones
  PLANNING: 'info',
  NOT_STARTED: 'neutral',
  IN_PROGRESS: 'default',
  ON_HOLD: 'warning',
  AT_RISK: 'warning',
  DELAYED: 'danger',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
  MISSED: 'danger',
  // tasks
  BACKLOG: 'neutral',
  TODO: 'secondary',
  CODE_REVIEW: 'info',
  TESTING: 'info',
  BLOCKED: 'danger',
  DONE: 'success',
  // priorities & severity
  LOWEST: 'neutral',
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  HIGHEST: 'danger',
  URGENT: 'danger',
  BLOCKER: 'danger',
  CRITICAL: 'danger',
  MAJOR: 'warning',
  MINOR: 'info',
  TRIVIAL: 'neutral',
  // finance
  DRAFT: 'neutral',
  ISSUED: 'info',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
  OVERDUE: 'danger',
  SUCCEEDED: 'success',
  FAILED: 'danger',
  REFUNDED: 'neutral',
  SUBMITTED: 'info',
  APPROVED: 'success',
  REJECTED: 'danger',
  // tenants / subscriptions / people
  TRIAL: 'info',
  TRIALING: 'info',
  PAST_DUE: 'warning',
  SUSPENDED: 'danger',
  EXPIRED: 'neutral',
  REMOVED: 'neutral',
  ACCEPTED: 'success',
  REVOKED: 'neutral',
  ON_LEAVE: 'warning',
  NOTICE_PERIOD: 'warning',
  EXITED: 'neutral',
  // sprints / integrations / CRM
  PLANNED: 'info',
  CONNECTED: 'success',
  ERROR: 'danger',
  DISCONNECTED: 'neutral',
  OPEN: 'info',
  WON: 'success',
  LOST: 'danger',
  // assets (LOST above)
  IN_STOCK: 'success',
  ASSIGNED: 'info',
  IN_REPAIR: 'warning',
  RETIRED: 'neutral',
};

export function statusVariant(status: string | null | undefined): BadgeVariant {
  return (status && STATUS_VARIANTS[status]) || 'neutral';
}

export interface StatusBadgeProps extends Omit<BadgeProps, 'variant' | 'children'> {
  status: string | null | undefined;
  /** Override the displayed text (defaults to `enumLabel(status)`). */
  label?: string;
}

/** `<StatusBadge status="IN_PROGRESS" />` → coloured "In progress" pill. */
export function StatusBadge({ status, label, dot = true, ...props }: StatusBadgeProps) {
  if (!status) return null;
  return (
    <Badge variant={statusVariant(status)} dot={dot} {...props}>
      {label ?? enumLabel(status)}
    </Badge>
  );
}
