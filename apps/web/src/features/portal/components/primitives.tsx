import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronLeft } from 'lucide-react';
import { PORTAL_STATUS_LABELS, type InvoiceStatus, type PortalProjectStatus, type PortalTaskStatus } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { PORTAL_STATUS_VARIANTS, invoiceStatus } from '../lib';

export function PortalStatusBadge({ status, className }: { status: PortalProjectStatus | PortalTaskStatus; className?: string }) {
  return (
    <Badge variant={PORTAL_STATUS_VARIANTS[status]} dot className={className}>
      {PORTAL_STATUS_LABELS[status]}
    </Badge>
  );
}

export function InvoiceStatusBadge({ invoice, className }: { invoice: { status: InvoiceStatus; isOverdue: boolean }; className?: string }) {
  const s = invoiceStatus(invoice);
  return (
    <Badge variant={s.variant} dot className={className}>
      {s.label}
    </Badge>
  );
}

export function ProgressBar({ value, label, className, size = 'md' }: { value: number; label?: string; className?: string; size?: 'sm' | 'md' }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? 'Progress'}
      className={cn('w-full overflow-hidden rounded-full bg-muted', size === 'sm' ? 'h-1.5' : 'h-2', className)}
    >
      <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Page heading used across the portal (title, optional back link, actions on the right). */
export function PortalPageHeader({
  title,
  description,
  back,
  meta,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 space-y-3 print:hidden">
      {back && (
        <Link to={back.to} className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground">
          <ChevronLeft className="size-4" /> {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {meta}
          </div>
          {description && <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** Small label/value pair used in detail headers. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium">{children}</dd>
    </div>
  );
}
