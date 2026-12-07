import { Link, useNavigate } from 'react-router';
import { ArrowRight, CalendarClock, CheckCircle2, FileSignature, FolderKanban, LifeBuoy, MessageSquare, Milestone, Wallet } from 'lucide-react';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { usePortalActivity, usePortalInvoices, usePortalProjects, usePortalQuotes } from '../api';
import { InvoiceStatusBadge, PortalStatusBadge, ProgressBar } from '../components/primitives';
import { PayNowButton } from '../components/PayNowButton';
import { ActivityList } from '../components/ActivityList';
import { usePortal, usePortalTitle } from '../lib';

export default function OverviewPage() {
  const me = usePortal();
  const navigate = useNavigate();
  usePortalTitle('Overview');
  const due = me.outstanding.find((o) => o.currency === me.currency) ?? me.outstanding[0];
  const greeting = greet();

  return (
    <div className="space-y-8">
      <section className="flex flex-col gap-1">
        <p className="text-sm font-medium text-primary">{me.client.name}</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {greeting}
          {me.user.firstName ? `, ${me.user.firstName}` : ''}
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">Here’s where things stand with {me.company.name} — project progress, what’s due and anything waiting on you.</p>
      </section>

      <section aria-label="At a glance" className={cn('grid gap-4 sm:grid-cols-2', me.features.quotes ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
        <StatCard label="Active projects" value={me.counts.activeProjects} icon={FolderKanban} hint="in progress" onClick={() => navigate('/portal/projects')} />
        <StatCard
          label="Amount due"
          value={due ? formatCurrency(due.amount, due.currency) : formatCurrency(0, me.currency)}
          icon={Wallet}
          hint={me.counts.unpaidInvoices ? `${me.counts.unpaidInvoices} unpaid invoice${me.counts.unpaidInvoices === 1 ? '' : 's'}` : 'All paid up'}
          onClick={() => navigate('/portal/invoices?status=open')}
        />
        {me.features.quotes && (
          <StatCard label="Quotes awaiting you" value={me.counts.pendingQuotes} icon={FileSignature} hint="need a decision" onClick={() => navigate('/portal/quotes')} />
        )}
        <StatCard label="Open requests" value={me.counts.openRequests} icon={LifeBuoy} hint="being handled" onClick={() => navigate('/portal/support')} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-6">
          <ActiveProjects />
          <RecentUpdates />
        </div>
        <div className="space-y-6">
          <InvoicesToPay />
          {me.features.quotes && <QuotesAwaiting />}
          <NeedHelp />
        </div>
      </div>
    </div>
  );
}

function greet() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function SectionHeader({ title, description, to, cta }: { title: string; description?: string; to?: string; cta?: string }) {
  return (
    <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
      <div className="space-y-1">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </div>
      {to && (
        <Button asChild variant="ghost" size="sm" className="shrink-0">
          <Link to={to}>
            {cta ?? 'View all'} <ArrowRight />
          </Link>
        </Button>
      )}
    </CardHeader>
  );
}

function ActiveProjects() {
  const q = usePortalProjects();
  const active = (q.data ?? []).filter((p) => p.status !== 'COMPLETED' && p.status !== 'CANCELLED').slice(0, 4);
  return (
    <Card>
      <SectionHeader title="Your projects" description="Progress across the work we’re delivering for you." to="/portal/projects" />
      <CardContent>
        {q.isLoading ? (
          <div className="space-y-4">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
        ) : active.length === 0 ? (
          <EmptyState icon={FolderKanban} title="No active projects" description="Projects we share with you will appear here with their progress and milestones." compact />
        ) : (
          <ul className="divide-y">
            {active.map((p) => (
              <li key={p.id}>
                <Link to={`/portal/projects/${p.id}`} className="group block rounded-lg py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium group-hover:text-primary">{p.name}</p>
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                        {p.nextMilestone ? (
                          <>
                            <Milestone className="size-3.5" /> Next: {p.nextMilestone.name}
                            {p.nextMilestone.dueDate && ` · ${formatDate(p.nextMilestone.dueDate)}`}
                          </>
                        ) : p.dueDate ? (
                          <>
                            <CalendarClock className="size-3.5" /> Target {formatDate(p.dueDate)}
                          </>
                        ) : (
                          p.code
                        )}
                      </p>
                    </div>
                    <PortalStatusBadge status={p.status} />
                  </div>
                  <div className="mt-2.5 flex items-center gap-3">
                    <ProgressBar value={p.progress} label={`${p.name} progress`} />
                    <span className="w-10 shrink-0 text-right text-xs font-medium tabular-nums">{p.progress}%</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function InvoicesToPay() {
  const q = usePortalInvoices({ page: 1, pageSize: 5, status: 'open' });
  const items = q.data?.items ?? [];
  return (
    <Card>
      <SectionHeader title="Invoices to pay" to="/portal/invoices?status=open" />
      <CardContent>
        {q.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
        ) : items.length === 0 ? (
          <div className="flex items-center gap-3 rounded-lg bg-success/8 px-4 py-3 text-sm">
            <CheckCircle2 className="size-5 shrink-0 text-success" />
            <span>You’re all paid up. Thank you!</span>
          </div>
        ) : (
          <ul className="divide-y">
            {items.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between gap-3 py-3">
                <Link to={`/portal/invoices/${inv.id}`} className="min-w-0 rounded outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="block truncate text-sm font-medium">{inv.number}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {formatCurrency(inv.balanceDue, inv.currency)} · due {formatDate(inv.dueDate)}
                  </span>
                </Link>
                <div className="flex shrink-0 items-center gap-2">
                  <InvoiceStatusBadge invoice={inv} className="hidden sm:inline-flex" />
                  <PayNowButton invoiceId={inv.id} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function QuotesAwaiting() {
  const q = usePortalQuotes();
  const pending = (q.data ?? []).filter((x) => x.canRespond).slice(0, 4);
  return (
    <Card>
      <SectionHeader title="Quotes awaiting your decision" to="/portal/quotes" />
      <CardContent>
        {q.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
        ) : pending.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing needs your approval right now.</p>
        ) : (
          <ul className="divide-y">
            {pending.map((qt) => (
              <li key={qt.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{qt.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {qt.number} · {formatCurrency(qt.total, qt.currency)} · valid until {formatDate(qt.validUntil)}
                  </p>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link to={`/portal/quotes/${qt.id}`}>Review</Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function RecentUpdates() {
  const q = usePortalActivity(undefined, 10);
  return (
    <Card>
      <SectionHeader title="Recent updates" description="Milestones, deliverables and messages across your projects." />
      <CardContent>
        {q.isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
        ) : !q.data?.length ? (
          <EmptyState icon={MessageSquare} title="No updates yet" description="As work moves forward you’ll see milestones, completed deliverables and replies here." compact />
        ) : (
          <ActivityList items={q.data} showProject />
        )}
      </CardContent>
    </Card>
  );
}

function NeedHelp() {
  const me = usePortal();
  return (
    <Card className="bg-primary-soft/40">
      <CardContent className="flex items-start gap-3 pt-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <LifeBuoy className="size-4" />
        </span>
        <div className="space-y-2">
          <div>
            <p className="text-sm font-semibold">Need something?</p>
            <p className="text-sm text-muted-foreground">Raise a request and the {me.company.name} team will pick it up. You can follow progress and reply right here.</p>
          </div>
          <Button asChild size="sm">
            <Link to="/portal/support?new=1">New request</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
