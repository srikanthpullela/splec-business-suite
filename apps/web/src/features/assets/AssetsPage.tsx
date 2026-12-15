import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Banknote, Boxes, Download, Handshake, MonitorSmartphone, Paperclip, Plus, Search, ShieldAlert } from 'lucide-react';
import { ASSET_CATEGORIES, ASSET_STATUSES, enumLabel, type AssetDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { StatCard } from '@/components/ui/stat-card';
import { apiErrorMessage } from '@/lib/api';
import { useAuth, useSession } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { fetchAllPages } from '@/features/finance/api';
import { downloadCsv, todayLocal } from '@/features/finance/utils';
import { useMemberOptions } from '@/features/projects/api';
import { useAssetSummary, useAssets } from './api';
import { AssetDialog } from './components/AssetDialog';
import { AssetDrawer, useAssetDrawer } from './components/AssetDrawer';
import { CATEGORY_ICONS, warrantyInfo } from './meta';

export default function AssetsPage() {
  const { can } = useAuth();
  const session = useSession();
  const [sp, setSp] = useSearchParams();
  const drawer = useAssetDrawer();
  const { params, filter, setFilter, setSearch, setPage, setPageSize, setSort } = useListParams({ sort: '-number' });
  const filters = { category: filter('category'), status: filter('status'), assignedToId: filter('assignedToId'), warranty: filter('warranty'), q: params.q };
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const list = useAssets({ ...params, ...filters });
  const summary = useAssetSummary();
  const members = useMemberOptions();
  const [exporting, setExporting] = useState(false);
  const adding = sp.get('new') === '1';
  const closeAdd = (o: boolean) => !o && setSp((p) => (p.delete('new'), p));
  const today = todayLocal();
  const currency = summary.data?.currency ?? session.tenant?.currency ?? 'INR';
  const count = (status: string) => summary.data?.byStatus.find((s) => s.status === status)?.count ?? 0;
  const filtered = Object.values(filters).some(Boolean);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllPages<AssetDto>('/assets', { ...filters, sort: params.sort });
      downloadCsv(
        `assets-${today}.csv`,
        ['Tag', 'Name', 'Category', 'Status', 'With', 'Since', 'Brand', 'Model', 'Serial number', 'Location', 'Purchase date', 'Cost', 'Currency', 'Vendor', 'Warranty until', 'Notes'],
        rows.map((a) => [a.tag, a.name, enumLabel(a.category), enumLabel(a.status), a.assignedTo?.name, a.assignedOn, a.brand, a.model, a.serialNumber, a.location, a.purchaseDate, a.purchaseCost, a.currency, a.vendor, a.warrantyUntil, a.notes]),
      );
    } catch (err) {
      toast.error("Couldn't export assets", { description: apiErrorMessage(err) });
    } finally {
      setExporting(false);
    }
  };

  const addButton = can('assets.manage') && (
    <Button onClick={() => setSp((p) => (p.set('new', '1'), p))}>
      <Plus className="size-4" /> Add asset
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Assets"
        description="Laptops, phones, licences and other equipment: who has what, since when, and what it cost."
        actions={
          <>
            <Button variant="outline" onClick={exportCsv} loading={exporting} disabled={!list.data?.items.length}>
              <Download className="size-4" /> Export CSV
            </Button>
            {addButton}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Assets"
          icon={Boxes}
          loading={summary.isLoading}
          value={summary.data?.total ?? 0}
          hint={`${count('IN_STOCK')} in stock${count('IN_REPAIR') ? ` · ${count('IN_REPAIR')} in repair` : ''}`}
        />
        <StatCard
          label="With people"
          icon={Handshake}
          loading={summary.isLoading}
          value={count('ASSIGNED')}
          hint="Click to see who has what"
          onClick={() => setFilter('status', filters.status === 'ASSIGNED' ? undefined : 'ASSIGNED')}
        />
        <StatCard
          label="Warranty ending in 30 days"
          icon={ShieldAlert}
          loading={summary.isLoading}
          value={summary.data?.warrantyExpiring ?? 0}
          hint={summary.data?.warrantyExpired ? `${summary.data.warrantyExpired} already out of warranty` : 'Assets still in use'}
          onClick={() => setFilter('warranty', filters.warranty === 'expiring' ? undefined : 'expiring')}
          className="col-span-2 sm:col-span-1"
        />
        <StatCard
          label="Value"
          icon={Banknote}
          loading={summary.isLoading}
          value={formatCurrency(summary.data?.value ?? '0', currency)}
          hint="Purchase cost of what you still have"
          className="col-span-2 sm:col-span-1"
        />
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <Input aria-label="Search assets" placeholder="Search name, tag, serial or person…" leading={<Search className="size-4" />} value={search} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
        <Select aria-label="Category" value={filters.category ?? ''} onChange={(e) => setFilter('category', e.target.value || undefined)} placeholder="All categories" options={enumOptions(ASSET_CATEGORIES, enumLabel)} />
        <Select aria-label="Status" value={filters.status ?? ''} onChange={(e) => setFilter('status', e.target.value || undefined)} placeholder="All statuses" options={enumOptions(ASSET_STATUSES, enumLabel)} />
        <Select
          aria-label="With"
          value={filters.assignedToId ?? ''}
          onChange={(e) => setFilter('assignedToId', e.target.value || undefined)}
          placeholder="Anyone or nobody"
          options={[{ value: 'none', label: 'Nobody (not handed out)' }, ...members.options.map((m) => ({ value: m.membershipId, label: m.name }))]}
        />
        <Select
          aria-label="Warranty"
          value={filters.warranty ?? ''}
          onChange={(e) => setFilter('warranty', e.target.value || undefined)}
          placeholder="Any warranty"
          options={[
            { value: 'expiring', label: 'Ending in 30 days' },
            { value: 'expired', label: 'Out of warranty' },
          ]}
        />
      </div>

      <DataTable<AssetDto>
        label="Assets"
        data={list.data}
        loading={list.isLoading || list.isFetching}
        error={list.error}
        onRetry={list.refetch}
        getRowId={(a) => a.id}
        onRowClick={(a) => drawer.open(a.id)}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={
          filtered ? (
            <EmptyState icon={MonitorSmartphone} title="No assets match" description="Try other filters or clear the search." />
          ) : (
            <EmptyState
              icon={MonitorSmartphone}
              title="No assets yet"
              description="Add the company's laptops, phones, monitors and licences to know who has what, and when warranties end."
              action={addButton || undefined}
            />
          )
        }
        columns={[
          { id: 'number', header: 'Tag', sortable: true, cell: (a) => <span className="whitespace-nowrap font-mono text-xs font-medium">{a.tag}</span> },
          {
            id: 'name',
            header: 'Asset',
            sortable: true,
            cell: (a) => {
              const Icon = CATEGORY_ICONS[a.category];
              const sub = [a.brand, a.model].filter(Boolean).join(' ') || a.serialNumber;
              return (
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium">
                      <span className="truncate">{a.name}</span>
                      {a.fileCount > 0 && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-normal text-muted-foreground" title={`${a.fileCount} ${a.fileCount === 1 ? 'file' : 'files'}`}>
                          <Paperclip className="size-3.5" aria-hidden />
                          {a.fileCount}
                        </span>
                      )}
                    </div>
                    {sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
                  </div>
                </div>
              );
            },
          },
          { id: 'category', header: 'Category', sortable: true, hideOnMobile: true, cell: (a) => enumLabel(a.category) },
          {
            id: 'with',
            header: 'With',
            cell: (a) =>
              a.assignedTo ? (
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar name={a.assignedTo.name} src={a.assignedTo.avatarUrl} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate">{a.assignedTo.name}</div>
                    {a.assignedOn && <div className="text-xs text-muted-foreground">since {formatDate(a.assignedOn)}</div>}
                  </div>
                </div>
              ) : (
                <span className="text-muted-foreground">{a.location ?? '—'}</span>
              ),
          },
          { id: 'status', header: 'Status', sortable: true, cell: (a) => <StatusBadge status={a.status} /> },
          {
            id: 'warrantyUntil',
            header: 'Warranty',
            sortable: true,
            hideOnMobile: true,
            cell: (a) => {
              const w = warrantyInfo(a.warrantyUntil, today);
              if (!w) return <span className="text-muted-foreground">—</span>;
              return (
                <span title={w.text} className={cn(w.tone === 'soon' && 'font-medium text-warning', w.tone === 'over' && 'text-muted-foreground line-through decoration-muted-foreground/50')}>
                  {formatDate(a.warrantyUntil)}
                </span>
              );
            },
          },
          {
            id: 'purchaseCost',
            header: 'Cost',
            sortable: true,
            align: 'right',
            hideOnMobile: true,
            cell: (a) => (a.purchaseCost ? <span className="tabular-nums">{formatCurrency(a.purchaseCost, a.currency)}</span> : <span className="text-muted-foreground">—</span>),
          },
        ]}
      />

      <AssetDialog
        open={adding}
        onOpenChange={closeAdd}
        // One URL update: close the dialog and open the new asset (two updates in a row could restore ?new=1).
        onSaved={(a) => setSp((p) => (p.delete('new'), p.set('asset', a.id), p))}
      />
      <AssetDrawer />
    </>
  );
}
