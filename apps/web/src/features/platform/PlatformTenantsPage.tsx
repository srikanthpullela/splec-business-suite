import { useEffect, useState } from 'react';
import { Ban, CalendarClock, CircleCheck, Crown, Ellipsis, Search, Server } from 'lucide-react';
import { toast } from 'sonner';
import { SUBSCRIPTION_STATUSES, TENANT_STATUSES, enumLabel, type PlatformTenantDto, type UpdatePlatformTenantInput } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { apiErrorMessage } from '@/lib/api';
import { useSession } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { formatDate, formatRelative } from '@/lib/utils';
import { useOpenBusiness } from '@/features/dashboard/useOpenBusiness';
import { usePlatformPlans, usePlatformTenants, useUpdatePlatformTenant } from './api';

type Action = { kind: 'status'; tenant: PlatformTenantDto; to: 'ACTIVE' | 'SUSPENDED' | 'CANCELLED' } | { kind: 'plan'; tenant: PlatformTenantDto } | { kind: 'trial'; tenant: PlatformTenantDto };

function PlanDialog({ tenant, onClose }: { tenant: PlatformTenantDto | null; onClose: () => void }) {
  const plans = usePlatformPlans();
  const update = useUpdatePlatformTenant();
  const [planKey, setPlanKey] = useState('');
  const [subStatus, setSubStatus] = useState('');
  useEffect(() => {
    setPlanKey(tenant?.plan?.key ?? '');
    setSubStatus('');
  }, [tenant]);
  const submit = () => {
    const body: UpdatePlatformTenantInput = {};
    if (planKey && planKey !== tenant!.plan?.key) body.planKey = planKey;
    if (subStatus) body.subscriptionStatus = subStatus as UpdatePlatformTenantInput['subscriptionStatus'];
    if (!body.planKey && !body.subscriptionStatus) return onClose();
    update
      .mutateAsync({ id: tenant!.id, ...body })
      .then(() => {
        toast.success(`Updated ${tenant!.name}`);
        onClose();
      })
      .catch((e) => toast.error("Couldn't change plan", { description: apiErrorMessage(e) }));
  };
  return (
    <Dialog open={!!tenant} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Change plan</DialogTitle>
          <DialogDescription>
            {tenant?.name} is on <strong>{tenant?.plan?.name ?? 'no plan'}</strong> ({enumLabel(tenant?.subscriptionStatus)}). Plan changes take effect immediately and start a new billing period.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FormField label="Plan">
            <Select value={planKey} onChange={(e) => setPlanKey(e.target.value)} options={(plans.data ?? []).map((p) => ({ value: p.key, label: `${p.name}${p.isPublic ? '' : ' (hidden)'}` }))} />
          </FormField>
          <FormField label="Subscription status" description="Leave unchanged to set Active when the plan changes.">
            <Select value={subStatus} onChange={(e) => setSubStatus(e.target.value)} placeholder="Unchanged" options={enumOptions(SUBSCRIPTION_STATUSES, enumLabel)} />
          </FormField>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={update.isPending}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TrialDialog({ tenant, onClose }: { tenant: PlatformTenantDto | null; onClose: () => void }) {
  const update = useUpdatePlatformTenant();
  const [days, setDays] = useState('14');
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= 365;
  const submit = () =>
    update
      .mutateAsync({ id: tenant!.id, extendTrialDays: n })
      .then((t) => {
        toast.success('Trial extended', { description: t.trialEndsAt ? `Now ends ${formatDate(t.trialEndsAt)}` : undefined });
        onClose();
      })
      .catch((e) => toast.error("Couldn't extend trial", { description: apiErrorMessage(e) }));
  return (
    <Dialog open={!!tenant} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Extend trial</DialogTitle>
          <DialogDescription>
            {tenant?.trialEndsAt ? `Current trial ends ${formatDate(tenant.trialEndsAt)}.` : 'No active trial — the extension starts today.'} Days are added to the later of today or the current end date.
          </DialogDescription>
        </DialogHeader>
        <FormField label="Days to add" error={valid ? undefined : 'Enter 1–365 days'}>
          <Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
        </FormField>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid} loading={update.isPending}>
            Extend trial
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function PlatformTenantsPage() {
  const session = useSession();
  const { open, opening } = useOpenBusiness();
  const { params, setPage, setPageSize, setSearch, filter, setFilter } = useListParams();
  const [term, setTerm] = useState(params.q ?? '');
  const debounced = useDebouncedValue(term, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const status = filter('status');
  const planKey = filter('plan');
  const q = usePlatformTenants({ page: params.page, pageSize: params.pageSize, q: params.q, status, planKey });
  const plans = usePlatformPlans();
  const update = useUpdatePlatformTenant();
  const [action, setAction] = useState<Action | null>(null);

  const statusAction = action?.kind === 'status' ? action : null;
  const statusCopy = {
    SUSPENDED: { title: 'Suspend company?', body: 'All members are blocked from the app immediately (they see a "suspended" message). No data is deleted.', label: 'Suspend', destructive: true },
    CANCELLED: { title: 'Cancel company?', body: 'Marks the company and its subscription as cancelled and blocks access. Data is retained.', label: 'Cancel company', destructive: true },
    ACTIVE: { title: 'Reactivate company?', body: 'Members regain access immediately.', label: 'Reactivate', destructive: false },
  } as const;

  return (
    <div className="space-y-6">
      <PageHeader title="Businesses" description="Every company on Elqyra — status, plan and size." />
      <Alert variant="info" title="Metadata only">
        This console shows account metadata and counts, not business records. Opening a dashboard requires an active membership and dashboard permission in that company; platform administrator status alone does not grant access.
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Input leading={<Search className="size-4" />} placeholder="Search name or slug…" value={term} onChange={(e) => setTerm(e.target.value)} className="w-64" aria-label="Search tenants" />
        <Select
          aria-label="Status"
          className="w-40"
          value={status ?? ''}
          onChange={(e) => setFilter('status', e.target.value || undefined)}
          options={[{ value: '', label: 'All statuses' }, ...enumOptions(TENANT_STATUSES, enumLabel)]}
        />
        <Select
          aria-label="Plan"
          className="w-40"
          value={planKey ?? ''}
          onChange={(e) => setFilter('plan', e.target.value || undefined)}
          options={[{ value: '', label: 'All plans' }, ...(plans.data ?? []).map((p) => ({ value: p.key, label: p.name }))]}
        />
      </div>
      <DataTable
        label="Tenants"
        data={q.data}
        loading={q.isLoading || q.isFetching}
        error={q.error}
        onRetry={() => q.refetch()}
        getRowId={(t) => t.id}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={<EmptyState icon={Server} title="No companies match" description="Adjust the search or filters." />}
        columns={[
          {
            id: 'name',
            header: 'Company',
            cell: (t) => (
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium">
                  {t.name} {t.isDemo && <Badge variant="neutral">Demo</Badge>}
                </div>
                <div className="text-xs text-muted-foreground">{t.slug}</div>
              </div>
            ),
          },
          { id: 'status', header: 'Status', cell: (t) => <StatusBadge status={t.status} /> },
          {
            id: 'plan',
            header: 'Plan',
            cell: (t) => (
              <div className="space-y-0.5">
                <div className="text-sm font-medium">{t.plan?.name ?? '—'}</div>
                {t.subscriptionStatus && <StatusBadge status={t.subscriptionStatus} dot={false} />}
              </div>
            ),
          },
          {
            id: 'trial',
            header: 'Trial ends',
            hideOnMobile: true,
            cell: (t) => (t.trialEndsAt && t.subscriptionStatus === 'TRIALING' ? <span title={formatDate(t.trialEndsAt)}>{formatRelative(t.trialEndsAt)}</span> : <span className="text-muted-foreground">—</span>),
          },
          { id: 'members', header: 'Members', align: 'right', hideOnMobile: true, cell: (t) => <span className="tabular-nums">{t.memberCount}</span> },
          { id: 'projects', header: 'Projects', align: 'right', hideOnMobile: true, cell: (t) => <span className="tabular-nums">{t.projectCount}</span> },
          { id: 'owner', header: 'Owner', hideOnMobile: true, cell: (t) => <span className="text-sm">{t.ownerEmail ?? '—'}</span> },
          { id: 'created', header: 'Created', hideOnMobile: true, cell: (t) => formatDate(t.createdAt) },
          {
            id: 'dashboard',
            header: 'Dashboard',
            cell: (t) => {
              const isMember = session.memberships.some((m) => m.tenantId === t.id && m.status === 'ACTIVE');
              if (!isMember) return <span className="text-xs text-muted-foreground">Membership required</span>;
              if (t.status === 'SUSPENDED' || t.status === 'CANCELLED') return <span className="text-xs text-muted-foreground">Company unavailable</span>;
              return <Button size="sm" variant="outline" disabled={!!opening} loading={opening === t.id} onClick={() => void open(t.id, t.name)}>Open</Button>;
            },
          },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (t) => (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${t.name}`}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setAction({ kind: 'plan', tenant: t })}>
                    <Crown /> Change plan
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAction({ kind: 'trial', tenant: t })}>
                    <CalendarClock /> Extend trial
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {t.status === 'SUSPENDED' || t.status === 'CANCELLED' ? (
                    <DropdownMenuItem onSelect={() => setAction({ kind: 'status', tenant: t, to: 'ACTIVE' })}>
                      <CircleCheck /> Reactivate
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem destructive onSelect={() => setAction({ kind: 'status', tenant: t, to: 'SUSPENDED' })}>
                      <Ban /> Suspend
                    </DropdownMenuItem>
                  )}
                  {t.status !== 'CANCELLED' && (
                    <DropdownMenuItem destructive onSelect={() => setAction({ kind: 'status', tenant: t, to: 'CANCELLED' })}>
                      <Ban /> Cancel company
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ),
          },
        ]}
      />

      <ConfirmDialog
        open={!!statusAction}
        onOpenChange={(o) => !o && setAction(null)}
        destructive={statusAction ? statusCopy[statusAction.to].destructive : false}
        title={statusAction ? statusCopy[statusAction.to].title : ''}
        description={statusAction ? `${statusAction.tenant.name}: ${statusCopy[statusAction.to].body}` : undefined}
        confirmLabel={statusAction ? statusCopy[statusAction.to].label : 'Confirm'}
        onConfirm={() =>
          update
            .mutateAsync({ id: statusAction!.tenant.id, status: statusAction!.to })
            .then(() => toast.success(`${statusAction!.tenant.name} is now ${enumLabel(statusAction!.to).toLowerCase()}`))
            .catch((e) => {
              toast.error("Couldn't update company", { description: apiErrorMessage(e) });
              throw e;
            })
        }
      />
      <PlanDialog tenant={action?.kind === 'plan' ? action.tenant : null} onClose={() => setAction(null)} />
      <TrialDialog tenant={action?.kind === 'trial' ? action.tenant : null} onClose={() => setAction(null)} />
    </div>
  );
}
