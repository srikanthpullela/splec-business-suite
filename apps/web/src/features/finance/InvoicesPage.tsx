import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Clock, FilePen, FileText, Plus, Search, Wallet } from 'lucide-react';
import type { InvoiceListDto } from '@splec/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { StatCard } from '@/components/ui/stat-card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth, useSession } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { formatCurrency, formatDate } from '@/lib/utils';
import { useInvoiceStats, useInvoices } from './api';
import { displayStatus, isDraftNumber } from './utils';

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'ISSUED', label: 'Issued' },
  { value: 'PARTIALLY_PAID', label: 'Partially paid' },
  { value: 'OVERDUE', label: 'Overdue' },
  { value: 'PAID', label: 'Paid' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export default function InvoicesPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const session = useSession();
  const currency = session.tenant?.currency ?? 'INR';
  const { params, filter, setFilter, setSearch, setPage, setPageSize, setSort } = useListParams({ sort: '-issueDate' });
  const status = filter('status') ?? '';
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const stats = useInvoiceStats();
  const list = useInvoices({ ...params, status: status || undefined });
  const s = stats.data;

  return (
    <>
      <PageHeader
        title="Invoices"
        description="GST-compliant invoices with automatic CGST/SGST/IGST, payments and receivables."
        actions={
          can('invoices.create') && (
            <Button asChild>
              <Link to="/finance/invoices/new">
                <Plus className="size-4" /> New invoice
              </Link>
            </Button>
          )
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Outstanding"
          icon={Wallet}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={formatCurrency(s?.outstanding, s?.currency ?? currency)}
          hint={s ? `${s.outstandingCount} unpaid invoice${s.outstandingCount === 1 ? '' : 's'}` : undefined}
          onClick={() => setFilter('status', 'ISSUED,PARTIALLY_PAID,OVERDUE')}
        />
        <StatCard
          label="Overdue"
          icon={Clock}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={<span className={s && Number(s.overdue) > 0 ? 'text-destructive' : undefined}>{formatCurrency(s?.overdue, s?.currency ?? currency)}</span>}
          hint={s ? `${s.overdueCount} past due` : undefined}
          onClick={() => setFilter('status', 'OVERDUE')}
        />
        <StatCard
          label="Paid this month"
          icon={FileText}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={formatCurrency(s?.paidThisMonth, s?.currency ?? currency)}
          hint="Payments received"
          onClick={() => navigate('/finance/payments')}
        />
        <StatCard
          label="Drafts"
          icon={FilePen}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={s?.draftCount ?? 0}
          hint={s ? formatCurrency(s.byStatus.DRAFT.total, s.currency) : undefined}
          onClick={() => setFilter('status', 'DRAFT')}
        />
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <Tabs value={TABS.some((t) => t.value === status) ? status : 'all'} onValueChange={(v) => setFilter('status', v === 'all' ? undefined : v)}>
          <TabsList className="lg:w-auto">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                {t.value !== 'all' && s && t.value !== 'OVERDUE' ? <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{s.byStatus[t.value as keyof typeof s.byStatus]?.count ?? 0}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="w-full lg:w-72">
          <Input
            aria-label="Search invoices"
            placeholder="Search number or client…"
            leading={<Search className="size-4" />}
            value={search}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
      </div>

      <DataTable<InvoiceListDto>
        label="Invoices"
        data={list.data}
        loading={list.isLoading || list.isFetching}
        error={list.error}
        onRetry={list.refetch}
        getRowId={(i) => i.id}
        onRowClick={(i) => navigate(`/finance/invoices/${i.id}`)}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={
          <EmptyState
            icon={FileText}
            title={status || params.q ? 'No invoices match these filters' : 'No invoices yet'}
            description={status || params.q ? 'Try another status or search term.' : 'Create your first GST invoice — taxes are calculated automatically.'}
            action={
              can('invoices.create') && !status && !params.q ? (
                <Button asChild>
                  <Link to="/finance/invoices/new">
                    <Plus className="size-4" /> New invoice
                  </Link>
                </Button>
              ) : undefined
            }
          />
        }
        columns={[
          {
            id: 'number',
            header: 'Number',
            sortable: true,
            cell: (i) => <span className="font-medium tabular-nums">{isDraftNumber(i.number) ? <span className="text-muted-foreground">Draft</span> : i.number}</span>,
          },
          { id: 'client', header: 'Client', cell: (i) => <span className="truncate">{i.clientName}</span> },
          { id: 'issueDate', header: 'Issued', sortable: true, hideOnMobile: true, cell: (i) => formatDate(i.issueDate) },
          {
            id: 'dueDate',
            header: 'Due',
            sortable: true,
            hideOnMobile: true,
            cell: (i) => <span className={i.isOverdue ? 'font-medium text-destructive' : undefined}>{formatDate(i.dueDate)}</span>,
          },
          { id: 'total', header: 'Total', sortable: true, align: 'right', cell: (i) => <span className="tabular-nums">{formatCurrency(i.total, i.currency)}</span> },
          {
            id: 'balanceDue',
            header: 'Balance',
            sortable: true,
            align: 'right',
            hideOnMobile: true,
            cell: (i) => <span className="tabular-nums">{i.status === 'CANCELLED' || i.status === 'DRAFT' ? '—' : formatCurrency(i.balanceDue, i.currency)}</span>,
          },
          { id: 'status', header: 'Status', cell: (i) => <StatusBadge status={displayStatus(i)} /> },
        ]}
      />
    </>
  );
}
