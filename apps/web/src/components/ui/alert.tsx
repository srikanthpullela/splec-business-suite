import type { HTMLAttributes, ReactNode } from 'react';
import { CircleExclamationPoint, CircleCheck, Info, TriangleExclamationPoint } from 'lucide-react';
import { cn } from '@/lib/utils';

const styles = {
  info: { box: 'border-info/30 bg-info/8 text-foreground', icon: Info, iconCls: 'text-info' },
  success: { box: 'border-success/30 bg-success/8 text-foreground', icon: CircleCheck, iconCls: 'text-success' },
  warning: { box: 'border-warning/35 bg-warning/10 text-foreground', icon: TriangleExclamationPoint, iconCls: 'text-warning' },
  danger: { box: 'border-destructive/30 bg-destructive/8 text-foreground', icon: CircleExclamationPoint, iconCls: 'text-destructive' },
} as const;

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: keyof typeof styles;
  title?: ReactNode;
  action?: ReactNode;
}

export function Alert({ variant = 'info', title, action, className, children, ...props }: AlertProps) {
  const s = styles[variant];
  const Icon = s.icon;
  return (
    <div
      role={variant === 'danger' || variant === 'warning' ? 'alert' : 'status'}
      className={cn('flex items-start gap-3 rounded-lg border px-3.5 py-3 text-sm', s.box, className)}
      {...props}
    >
      <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', s.iconCls)} />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="font-medium leading-5">{title}</p>}
        {children && <div className="text-muted-foreground [&_a]:font-medium [&_a]:text-foreground [&_a]:underline">{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
