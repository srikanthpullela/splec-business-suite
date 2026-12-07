import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { CalendarClock, FileCheck, Plus, Search, Target, Trophy } from 'lucide-react';
import type { QuotationListDto, QuotationStatus } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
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
import { useQuotationStats, useQuotations } from './api';
import { QUOTATION_STATUS_LABELS, QuotationStatusBadge } from './components/QuotationStatusBadge';

const TABS: { value: 'all' | QuotationStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  ...(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED'] as const).map((s) => ({
    value: s,
    label: QUOTATION_STATUS_LABELS[s],
  })),
];

export default function QuotationsPage() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [sp] = useSearchParams();
  const { can } = useAuth();
  const session = useSession();
  const isCrm = pathname.startsWith('/crm');
  const noun = isCrm ? 'proposal' : 'quotation';
  const currency = session.tenant?.currency ?? 'INR';
  const { params, filter, setFilter, setSearch, setPage, setPageSize, setSort } = useListParams({
    sort: '-issueDate',
  });
  const status = filter('status') ?? '';
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const canCreate = can('quotations.create');
  const newHref = '/finance/quotations/new';
  // ⌘K quick-create.
  useEffect(() => {
    if (sp.get('new') === '1' && canCreate) navigate(newHref, { replace: true });
  }, [sp, canCreate, navigate]);

  const stats = useQuotationStats();
  const list = useQuotations({ ...params, status: status || undefined });
  const s = stats.data;
  const won = s
    ? (Number(s.byStatus.ACCEPTED.total) + Number(s.byStatus.CONVERTED.total)).toFixed(2)
    : undefined;

  return (
    <>
      <PageHeader
        title={isCrm ? 'Proposals' : 'Quotations'}
        description={
          isCrm
            ? 'Send proposals to prospects and clients, track views and approvals, and turn wins into projects and invoices.'
            : 'GST-ready quotations with versions, online client approval and one-click conversion to invoices.'
        }
        actions={
          canCreate && (
            <Button asChild>
              <Link to={newHref}>
                <Plus className="size-4" /> New {noun}
              </Link>
            </Button>
          )
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Open value"
          icon={Target}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={formatCurrency(s?.openValue, s?.currency ?? currency)}
          hint={s ? `${s.openCount} awaiting the client's decision` : undefined}
          onClick={() => setFilter('status', 'SENT')}
        />
        <StatCard
          label="Acceptance rate"
          icon={Trophy}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={
            s?.acceptanceRate === null || s?.acceptanceRate === undefined
              ? '—'
              : `${Math.round(s.acceptanceRate * 100)}%`
          }
          hint={
            s
              ? s.decidedCount
                ? `Of ${s.decidedCount} decided (accepted, rejected or expired)`
                : 'No decisions yet'
              : undefined
          }
        />
        <StatCard
          label="Expiring this week"
          icon={CalendarClock}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={
            <span className={s && s.expiringThisWeek > 0 ? 'text-warning' : undefined}>
              {s?.expiringThisWeek ?? 0}
            </span>
          }
          hint={s ? `${formatCurrency(s.expiringThisWeekValue, s.currency)} still open` : undefined}
          onClick={() => setFilter('status', 'SENT')}
        />
        <StatCard
          label="Won"
          icon={FileCheck}
          loading={stats.isLoading}
          unavailable={stats.isError}
          value={formatCurrency(won, s?.currency ?? currency)}
          hint={
            s ? `${s.byStatus.ACCEPTED.count + s.byStatus.CONVERTED.count} accepted or converted` : undefined
          }
          onClick={() => setFilter('status', 'ACCEPTED,CONVERTED')}
        />
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <Tabs
          value={TABS.some((t) => t.value === status) ? status : 'all'}
          onValueChange={(v) => setFilter('status', v === 'all' ? undefined : v)}
        >
          <TabsList className="lg:w-auto">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                {t.value !== 'all' && s ? (
                  <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                    {s.byStatus[t.value].count}
                  </span>
                ) : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="w-full lg:w-72">
          <Input
            aria-label={`Search ${noun}s`}
            placeholder="Search number, title or client…"
            leading={<Search className="size-4" />}
            value={search}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
      </div>

      <DataTable<QuotationListDto>
        label={isCrm ? 'Proposals' : 'Quotations'}
        data={list.data}
        loading={list.isLoading || list.isFetching}
        error={list.error}
        onRetry={list.refetch}
        getRowId={(q) => q.id}
        onRowClick={(q) => navigate(`/finance/quotations/${q.id}`)}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={
          <EmptyState
            icon={FileCheck}
            title={status || params.q ? `No ${noun}s match these filters` : `No ${noun}s yet`}
            description={
              status || params.q
                ? 'Try another status or search term.'
                : 'Create a GST-ready quotation, send it with a link the client can accept online, then convert it into an invoice or project.'
            }
            action={
              canCreate && !status && !params.q ? (
                <Button asChild>
                  <Link to={newHref}>
                    <Plus className="size-4" /> New {noun}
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
            cell: (q) => (
              <span className="flex items-center gap-1.5 font-medium tabular-nums">
                {q.number}
                {q.version > 1 && (
                  <Badge variant="outline" className="font-normal">
                    v{q.version}
                  </Badge>
                )}
              </span>
            ),
          },
          {
            id: 'title',
            header: 'Title',
            sortable: true,
            cell: (q) => <span className="line-clamp-1">{q.title}</span>,
          },
          {
            id: 'client',
            header: 'Client',
            hideOnMobile: true,
            cell: (q) => <span className="truncate">{q.clientName}</span>,
          },
          {
            id: 'issueDate',
            header: 'Issued',
            sortable: true,
            hideOnMobile: true,
            cell: (q) => formatDate(q.issueDate),
          },
          {
            id: 'validUntil',
            header: 'Valid until',
            sortable: true,
            hideOnMobile: true,
            cell: (q) => (
              <span className={q.status === 'EXPIRED' ? 'text-muted-foreground line-through' : undefined}>
                {formatDate(q.validUntil)}
              </span>
            ),
          },
          {
            id: 'total',
            header: 'Total',
            sortable: true,
            align: 'right',
            cell: (q) => <span className="tabular-nums">{formatCurrency(q.total, q.currency)}</span>,
          },
          {
            id: 'status',
            header: 'Status',
            sortable: true,
            cell: (q) => <QuotationStatusBadge status={q.status} />,
          },
        ]}
      />
    </>
  );
}
