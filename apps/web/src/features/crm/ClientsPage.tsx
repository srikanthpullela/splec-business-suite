import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Building2, Plus, Search, User } from 'lucide-react';
import { CLIENT_STATUSES, enumLabel, type ClientDto } from '@splec/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { cn, formatCurrency, formatNumber } from '@/lib/utils';
import { useClients, useMemberOptions } from './api';
import { ClientFormDialog } from './components/ClientFormDialog';
import { MemberChip } from './components/shared';

export default function ClientsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const { params, filter, setFilter, setPage, setPageSize, setSearch, setSort } = useListParams({ pageSize: 20 });
  const status = filter('status');
  const ownerId = filter('ownerId');
  const members = useMemberOptions();
  const clients = useClients({ ...params, status, ownerId });
  const createOpen = sp.get('new') === '1';

  const [search, setSearchText] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((debounced || undefined) !== params.q) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const setCreateOpen = (open: boolean) =>
    setSp(
      (p) => {
        if (open) p.set('new', '1');
        else p.delete('new');
        return p;
      },
      { replace: !open },
    );

  const filtered = Boolean(params.q || status || ownerId);
  const canCreate = can('clients.create');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Clients"
        description="Customer accounts, contacts, projects and billing."
        actions={
          canCreate && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus /> New client
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="sm:w-72">
          <Input aria-label="Search clients" placeholder="Search name, email, phone, GSTIN…" leading={<Search />} value={search} onChange={(e) => setSearchText(e.target.value)} />
        </div>
        <div className="sm:w-40">
          <Select
            aria-label="Status"
            placeholder="All statuses"
            value={status ?? ''}
            onChange={(e) => setFilter('status', e.target.value || undefined)}
            options={enumOptions(CLIENT_STATUSES, enumLabel)}
          />
        </div>
        <div className="sm:w-48">
          <Select
            aria-label="Owner"
            placeholder="Any owner"
            value={ownerId ?? ''}
            onChange={(e) => setFilter('ownerId', e.target.value || undefined)}
            options={[{ value: 'me', label: 'Owned by me' }, ...(members.data ?? []).map((m) => ({ value: m.membershipId, label: m.name }))]}
          />
        </div>
      </div>
      <DataTable<ClientDto>
        label="Clients"
        data={clients.data}
        loading={clients.isLoading || clients.isFetching}
        error={clients.error}
        onRetry={() => clients.refetch()}
        getRowId={(c) => c.id}
        onRowClick={(c) => navigate(`/crm/clients/${c.id}`)}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={
          <EmptyState
            compact
            icon={Building2}
            title={filtered ? 'No clients match your filters' : 'No clients yet'}
            description={filtered ? 'Try a different search or clear the filters.' : 'Add a client or convert a won lead to get started.'}
            action={
              !filtered &&
              canCreate && (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus /> New client
                </Button>
              )
            }
          />
        }
        columns={[
          {
            id: 'name',
            header: 'Client',
            sortable: true,
            cell: (c) => (
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  {c.type === 'COMPANY' ? <Building2 className="size-4" /> : <User className="size-4" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium">{c.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{[enumLabel(c.type), c.city].filter(Boolean).join(' · ')}</p>
                </div>
              </div>
            ),
          },
          {
            id: 'contact',
            header: 'Email / phone',
            hideOnMobile: true,
            cell: (c) => (
              <div className="min-w-0 text-sm">
                <p className="truncate">{c.email ?? '—'}</p>
                {c.phone && <p className="truncate text-xs text-muted-foreground">{c.phone}</p>}
              </div>
            ),
          },
          { id: 'owner', header: 'Owner', hideOnMobile: true, cell: (c) => <MemberChip member={c.owner} empty="—" /> },
          { id: 'projects', header: 'Projects', align: 'right', hideOnMobile: true, cell: (c) => formatNumber(c.counts.projects) },
          {
            id: 'outstanding',
            header: 'Outstanding',
            align: 'right',
            cell: (c) => (
              <span className={cn('tabular-nums', Number(c.outstanding) > 0 ? 'font-medium' : 'text-muted-foreground')}>
                {formatCurrency(c.outstanding, c.currency)}
              </span>
            ),
          },
          { id: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
        ]}
      />
      <ClientFormDialog open={createOpen} onOpenChange={setCreateOpen} onSaved={(c) => navigate(`/crm/clients/${c.id}`)} />
    </div>
  );
}
