import type { ComponentType, ReactNode } from 'react';
import { useNavigate } from 'react-router';
import {
  Banknote,
  Briefcase,
  Bug,
  CircleCheck,
  ClipboardList,
  FileText,
  Gem,
  Hourglass,
  PiggyBank,
  Receipt,
  TriangleAlert,
  Users,
  Building2,
  Wallet,
} from 'lucide-react';
import type { DashboardKpis } from '@splec/shared';
import { StatCard } from '@/components/ui/stat-card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn, formatCompactCurrency, formatCurrency, formatNumber, pluralize } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

interface Kpi {
  key: string;
  label: string;
  value: ReactNode;
  icon: ComponentType<{ className?: string }>;
  hint?: ReactNode;
  href?: string;
}

function Money({ amount, currency, tone }: { amount: string; currency: string; tone?: boolean }) {
  const negative = Number(amount) < 0;
  return (
    <Tooltip content={formatCurrency(amount, currency)}>
      <span className={cn(tone && negative && 'text-destructive')}>{formatCompactCurrency(amount, currency)}</span>
    </Tooltip>
  );
}

export function KpiGrid({ kpis, currency, periodLabel }: { kpis: DashboardKpis; currency: string; periodLabel: string }) {
  const navigate = useNavigate();
  const overview: Kpi[] = [];
  const n = (v: number) => formatNumber(v);

  if (kpis.activeProjects !== null) {
    overview.push({ key: 'active', label: 'Active projects', value: n(kpis.activeProjects), icon: Briefcase, hint: `of ${n(kpis.totalProjects ?? 0)} total`, href: '/projects' });
    overview.push({
      key: 'delayed',
      label: 'Delayed / at risk',
      value: <span className={cn(kpis.delayedProjects && 'text-destructive')}>{n(kpis.delayedProjects ?? 0)}</span>,
      icon: TriangleAlert,
      hint: 'overdue, delayed or at risk',
      href: '/projects',
    });
    overview.push({ key: 'completed', label: 'Completed projects', value: n(kpis.completedProjects ?? 0), icon: CircleCheck, hint: `${n(kpis.onHoldProjects ?? 0)} on hold`, href: '/projects' });
  }
  if (kpis.totalClients !== null) {
    overview.push({ key: 'clients', label: 'Clients', value: n(kpis.totalClients), icon: Building2, hint: `${n(kpis.activeClients ?? 0)} active`, href: '/crm/clients' });
  }
  if (kpis.totalEmployees !== null) {
    overview.push({ key: 'team', label: 'Team members', value: n(kpis.totalEmployees), icon: Users, hint: 'active members', href: '/people/employees' });
  }
  if (kpis.pendingTasks !== null) {
    overview.push({
      key: 'tasks',
      label: 'Pending tasks',
      value: n(kpis.pendingTasks),
      icon: ClipboardList,
      hint: kpis.overdueTasks ? <span className="text-destructive">{n(kpis.overdueTasks)} overdue</span> : 'none overdue',
      href: '/tasks',
    });
    overview.push({ key: 'bugs', label: 'Open bugs', value: n(kpis.openBugs ?? 0), icon: Bug, href: '/tickets' });
  }
  if (kpis.totalProjectValue !== null) {
    overview.push({ key: 'value', label: 'Total project value', value: <Money amount={kpis.totalProjectValue} currency={currency} />, icon: Gem, hint: 'contract value, excl. cancelled' });
  }

  const finance: Kpi[] =
    kpis.invoicedRevenue !== null
      ? [
          { key: 'invoiced', label: 'Invoiced', value: <Money amount={kpis.invoicedRevenue} currency={currency} />, icon: FileText, hint: periodLabel, href: '/finance/invoices' },
          { key: 'collected', label: 'Collected', value: <Money amount={kpis.paymentsReceived ?? '0'} currency={currency} />, icon: Banknote, hint: periodLabel, href: '/finance/payments' },
          {
            key: 'outstanding',
            label: 'Outstanding',
            value: <Money amount={kpis.outstandingInvoices ?? '0'} currency={currency} />,
            icon: Hourglass,
            hint: pluralize(kpis.outstandingInvoicesCount ?? 0, 'unpaid invoice'),
            href: '/finance/invoices',
          },
          { key: 'expenses', label: 'Expenses', value: <Money amount={kpis.totalExpenses ?? '0'} currency={currency} />, icon: Receipt, hint: `approved · ${periodLabel}`, href: '/finance/expenses' },
          {
            key: 'profit',
            label: 'Est. profit (cash basis)',
            value: <Money amount={kpis.estimatedProfit ?? '0'} currency={currency} tone />,
            icon: PiggyBank,
            hint: 'collected − expenses',
            href: '/finance/reports',
          },
        ]
      : [];

  return (
    <div className="space-y-4">
      {overview.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {overview.map((k) => (
            <StatCard key={k.key} label={k.label} value={k.value} icon={k.icon} hint={k.hint} onClick={k.href ? () => navigate(k.href!) : undefined} />
          ))}
        </div>
      )}
      {finance.length > 0 && (
        <section aria-label="Finance" className="space-y-2">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Wallet className="size-3.5" /> Finance · {periodLabel}
          </h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {finance.map((k) => (
              <StatCard key={k.key} label={k.label} value={k.value} icon={k.icon} hint={k.hint} onClick={k.href ? () => navigate(k.href!) : undefined} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function KpiGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 8 }).map((_, i) => (
        <StatCard key={i} label=" " value="" loading />
      ))}
    </div>
  );
}

export function WidgetSkeleton({ className, rows = 4 }: { className?: string; rows?: number }) {
  return (
    <div className={cn('rounded-xl border bg-card p-5 shadow-xs', className)}>
      <Skeleton className="mb-2 h-4 w-36" />
      <Skeleton className="mb-5 h-3 w-52" />
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    </div>
  );
}
