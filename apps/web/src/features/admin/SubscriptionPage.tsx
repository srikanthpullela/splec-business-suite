import { useState } from 'react';
import { CalendarClock, Check, Crown, FolderKanban, HardDrive, Mail, Plug, ShieldCheck, Users } from 'lucide-react';
import { toast } from 'sonner';
import { enumLabel, type BillingCycle, type PlanDto, type PlanLimitViolation } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatBytes } from '@/lib/files';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { useChangePlan, usePlans, useSubscription } from './subscription/api';
import { StoragePanel } from './subscription/StoragePanel';
import { UsageMeter } from './subscription/UsageMeter';

const CONTACT_EMAIL = 'info@elqyra.com';
const LIMIT_LABELS: Record<string, string> = { employees: 'team members', projects: 'active projects', integrations: 'integrations', storageGb: 'GB storage' };

function priceFor(plan: PlanDto, cycle: BillingCycle) {
  const raw = cycle === 'YEARLY' ? plan.priceYearly : plan.priceMonthly;
  return raw === null ? null : Number(raw);
}

function yearlySavings(plan: PlanDto) {
  if (plan.priceMonthly === null || plan.priceYearly === null) return 0;
  return Math.max(0, Number(plan.priceMonthly) * 12 - Number(plan.priceYearly));
}

export default function SubscriptionPage() {
  const { can } = useAuth();
  const sub = useSubscription();
  const plans = usePlans();
  const change = useChangePlan();
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [confirmFree, setConfirmFree] = useState(false);
  const [violations, setViolations] = useState<PlanLimitViolation[] | null>(null);
  const [contactPlan, setContactPlan] = useState<PlanDto | null>(null);
  const canManage = can('subscription.manage');

  const current = sub.data;
  const maxSavingPct = Math.max(0, ...(plans.data ?? []).map((p) => (p.priceMonthly && Number(p.priceMonthly) > 0 ? Math.round((yearlySavings(p) / (Number(p.priceMonthly) * 12)) * 100) : 0)));
  const isFree = (p: PlanDto) => p.priceMonthly !== null && Number(p.priceMonthly) === 0;

  const switchToFree = () =>
    change
      .mutateAsync({ planKey: 'free', billingCycle: 'MONTHLY' })
      .then(() => toast.success('You are now on the Free plan'))
      .catch((e) => {
        if (isApiError(e) && e.code === 'PLAN_LIMIT') {
          setViolations(((e.details as { violations?: PlanLimitViolation[] })?.violations ?? []) as PlanLimitViolation[]);
          return;
        }
        toast.error("Couldn't change plan", { description: apiErrorMessage(e) });
        throw e;
      });

  if (sub.error) return <ErrorState error={sub.error} onRetry={() => sub.refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader title="Subscription" description="Your Elqyra plan, trial and usage. This is billing for Elqyra itself — separate from the invoices you send your clients." />

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardDescription>Current plan</CardDescription>
            {current ? (
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-2xl">{current.plan.name}</CardTitle>
                <StatusBadge status={current.status} label={current.status === 'TRIALING' ? 'Trial' : undefined} />
              </div>
            ) : (
              <Skeleton className="h-8 w-40" />
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {!current ? (
              <Skeleton className="h-20" />
            ) : (
              <>
                <p className="text-sm text-muted-foreground">{current.plan.description}</p>
                {current.status === 'TRIALING' && current.trialEndsAt && (
                  <Alert variant={current.trialDaysLeft !== null && current.trialDaysLeft <= 3 ? 'warning' : 'info'} title={`${current.trialDaysLeft ?? 0} ${current.trialDaysLeft === 1 ? 'day' : 'days'} left in your trial`}>
                    Trial ends {formatDate(current.trialEndsAt)}. Online checkout isn't live yet — to continue on a paid plan, contact {CONTACT_EMAIL}, or switch to Free anytime.
                  </Alert>
                )}
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Billing cycle</dt>
                    <dd className="font-medium">{enumLabel(current.billingCycle)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{current.cancelAtPeriodEnd ? 'Ends on' : 'Renews / period ends'}</dt>
                    <dd className="flex items-center gap-1 font-medium">
                      <CalendarClock className="size-3.5 text-muted-foreground" />
                      {current.currentPeriodEnd ? formatDate(current.currentPeriodEnd) : current.status === 'TRIALING' ? 'After trial' : 'No end date'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">List price</dt>
                    <dd className="font-medium">
                      {priceFor(current.plan, current.billingCycle) === null
                        ? 'Custom'
                        : `${formatCurrency(priceFor(current.plan, current.billingCycle)!)} / ${current.billingCycle === 'YEARLY' ? 'year' : 'month'}`}
                    </dd>
                  </div>
                  {current.currentPeriodStart && (
                    <div>
                      <dt className="text-muted-foreground">Period started</dt>
                      <dd className="font-medium">{formatDate(current.currentPeriodStart)}</dd>
                    </div>
                  )}
                </dl>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Usage</CardTitle>
            <CardDescription>Against your plan limits</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            {!current ? (
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10" />)
            ) : (
              <>
                <UsageMeter label="Team members" icon={Users} meter={current.usage.employees} />
                <UsageMeter label="Active projects" icon={FolderKanban} meter={current.usage.projects} />
                <UsageMeter label="Integrations" icon={Plug} meter={current.usage.integrations} />
                <UsageMeter label="File storage" icon={HardDrive} meter={current.usage.storage} format={formatBytes} />
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <StoragePanel />

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Plans</h2>
            <p className="text-sm text-muted-foreground">Prices in INR, excluding GST.</p>
          </div>
          <div className="inline-flex rounded-lg border border-border bg-subtle p-0.5" role="radiogroup" aria-label="Billing cycle">
            {(['MONTHLY', 'YEARLY'] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={cycle === c}
                onClick={() => setCycle(c)}
                className={cn('rounded-md px-3 py-1.5 text-sm font-medium transition-colors', cycle === c ? 'bg-card shadow-xs' : 'text-muted-foreground hover:text-foreground')}
              >
                {c === 'MONTHLY' ? 'Monthly' : 'Yearly'}
                {c === 'YEARLY' && maxSavingPct > 0 && <span className="ml-1 text-xs text-success">save up to {maxSavingPct}%</span>}
              </button>
            ))}
          </div>
        </div>

        {plans.error ? (
          <ErrorState error={plans.error} onRetry={() => plans.refetch()} compact />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {(plans.data ?? Array.from({ length: 5 }, () => null)).map((p, i) =>
              !p ? (
                <Skeleton key={i} className="h-80 rounded-xl" />
              ) : (
                <Card key={p.id} className={cn('flex flex-col', current?.plan.key === p.key && 'ring-2 ring-primary')}>
                  <CardHeader className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="flex items-center gap-1.5">
                        {p.key === 'enterprise' && <Crown className="size-4 text-warning" />}
                        {p.name}
                      </CardTitle>
                      {current?.plan.key === p.key && <Badge variant="primary">Current</Badge>}
                    </div>
                    <CardDescription className="min-h-10">{p.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-4">
                    <div>
                      {priceFor(p, cycle) === null ? (
                        <div className="text-2xl font-semibold">Custom</div>
                      ) : (
                        <div className="flex items-baseline gap-1">
                          <span className="text-2xl font-semibold tabular-nums">{formatCurrency(priceFor(p, cycle)!)}</span>
                          <span className="text-sm text-muted-foreground">/{cycle === 'YEARLY' ? 'year' : 'month'}</span>
                        </div>
                      )}
                      <div className="h-5 text-xs text-success">
                        {cycle === 'YEARLY' && yearlySavings(p) > 0 && `Save ${formatCurrency(yearlySavings(p))} a year`}
                      </div>
                    </div>
                    <ul className="flex-1 space-y-1.5 text-sm">
                      {p.highlights.map((h) => (
                        <li key={h} className="flex gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-success" /> {h}
                        </li>
                      ))}
                    </ul>
                    <div className="text-xs text-muted-foreground">
                      {(Object.keys(LIMIT_LABELS) as (keyof PlanDto['limits'])[]).map((k) => `${p.limits[k] ?? 'Unlimited'} ${LIMIT_LABELS[k]}`).join(' · ')}
                    </div>
                    {current?.plan.key === p.key && current.status === 'ACTIVE' ? (
                      <Button variant="outline" disabled>
                        Current plan
                      </Button>
                    ) : !canManage ? (
                      <Button variant="outline" disabled>
                        Ask an owner to change plans
                      </Button>
                    ) : isFree(p) ? (
                      <Button variant="outline" onClick={() => setConfirmFree(true)}>
                        Switch to Free
                      </Button>
                    ) : (
                      <Button variant={p.key === 'professional' ? 'default' : 'outline'} onClick={() => setContactPlan(p)}>
                        {p.key === 'enterprise' ? 'Contact sales' : current?.plan.key === p.key ? `Continue on ${p.name}` : `Choose ${p.name}`}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ),
            )}
          </div>
        )}

        <Alert variant="success" title="Never paywalled">
          <span className="flex items-start gap-1.5">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" /> Data export and security features (MFA, roles & permissions, audit logs, encryption) are included on every plan, including Free.
          </span>
        </Alert>
      </section>

      <ConfirmDialog
        open={confirmFree}
        onOpenChange={setConfirmFree}
        title="Switch to the Free plan?"
        description="The change takes effect immediately. Your data is kept, but Free allows 3 team members, 3 active projects and 1 integration."
        confirmLabel="Switch to Free"
        onConfirm={switchToFree}
      />

      <Dialog open={!!violations} onOpenChange={(o) => !o && setViolations(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Reduce usage to switch to Free</DialogTitle>
            <DialogDescription>Your company currently uses more than the Free plan allows. Nothing was changed.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2 text-sm">
            {violations?.map((v) => (
              <li key={v.resource} className="flex justify-between rounded-lg border border-border px-3 py-2">
                <span>{enumLabel(LIMIT_LABELS[v.resource] ?? v.resource)}</span>
                <span className="tabular-nums">
                  <span className="font-medium text-destructive">{v.used}</span> / {v.limit}
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button onClick={() => setViolations(null)}>Got it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!contactPlan} onOpenChange={(o) => !o && setContactPlan(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{contactPlan?.key === 'enterprise' ? 'Talk to us about Enterprise' : `Upgrade to ${contactPlan?.name}`}</DialogTitle>
            <DialogDescription>
              Online payments for Elqyra plans are coming soon. Until then, email us or ask your platform admin and we'll switch your plan for you — no data is lost.
            </DialogDescription>
          </DialogHeader>
          {contactPlan && priceFor(contactPlan, cycle) !== null && (
            <p className="text-sm">
              List price: <span className="font-medium">{formatCurrency(priceFor(contactPlan, cycle)!)}</span> / {cycle === 'YEARLY' ? 'year' : 'month'} + GST.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setContactPlan(null)}>
              Close
            </Button>
            <Button asChild>
              <a href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Elqyra ${contactPlan?.name ?? ''} plan (${cycle.toLowerCase()})`)}`}>
                <Mail /> Email {CONTACT_EMAIL}
              </a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
