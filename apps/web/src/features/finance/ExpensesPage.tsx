import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Check, Download, Ellipsis, Paperclip, Pencil, Plus, Receipt, Repeat, Search, Trash, Wallet, X } from 'lucide-react';
import { EXPENSE_CATEGORIES, EXPENSE_STATUSES, enumLabel, type ExpenseDto } from '@splec/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth, useSession } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { formatCurrency, formatDate } from '@/lib/utils';
import { fetchAllPages, useExpenseAction, useExpenseSummary, useExpenses, useProjectOptions } from './api';
import { ExpenseDialog } from './components/ExpenseDialog';
import { ExpenseReceiptsDialog, useCanAttachToExpense } from './components/ExpenseReceipts';
import { downloadCsv } from './utils';

type Action = 'approve' | 'reject' | 'mark-paid' | 'delete';

export default function ExpensesPage() {
  const { can } = useAuth();
  const session = useSession();
  const me = session.membership;
  const [sp, setSp] = useSearchParams();
  const { params, filter, setFilter, setSearch, setPage, setPageSize, setSort } = useListParams({ sort: '-expenseDate' });
  const filters = { category: filter('category'), status: filter('status'), projectId: filter('projectId'), from: filter('from'), to: filter('to'), q: params.q };
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const list = useExpenses({ ...params, ...filters });
  const summary = useExpenseSummary(filters);
  const projects = useProjectOptions(undefined);
  const action = useExpenseAction();
  const [editing, setEditing] = useState<ExpenseDto | null>(null);
  const [receipts, setReceipts] = useState<ExpenseDto | null>(null);
  const canAttach = useCanAttachToExpense();
  const [pending, setPending] = useState<{ action: Action; expense: ExpenseDto } | null>(null);
  const [reason, setReason] = useState('');
  const [exporting, setExporting] = useState(false);
  const dialogOpen = sp.get('new') === '1' || !!editing;
  const closeDialog = (o: boolean) => {
    if (o) return;
    setEditing(null);
    setSp((p) => {
      p.delete('new');
      return p;
    });
  };
  const currency = summary.data?.currency ?? session.tenant?.currency ?? 'INR';

  const isMine = (e: ExpenseDto) => !!me && e.createdBy?.membershipId === me.id;
  const canDecide = (e: ExpenseDto) => can('expenses.approve') && (!isMine(e) || !!me?.isOwner);

  const runAction = () => {
    if (!pending) return;
    const { action: a, expense } = pending;
    const labels: Record<Action, string> = { approve: 'Expense approved', reject: 'Expense rejected', 'mark-paid': 'Marked as paid', delete: 'Expense deleted' };
    return action
      .mutateAsync({ id: expense.id, action: a, reason: reason || undefined })
      .then(() => toast.success(labels[a]))
      .catch((err) => {
        toast.error("Couldn't update expense", { description: apiErrorMessage(err) });
        throw err;
      });
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllPages<ExpenseDto>('/expenses', { ...filters, sort: params.sort });
      downloadCsv(
        `expenses-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Date', 'Description', 'Vendor', 'Category', 'Project', 'Amount', 'Tax', 'Currency', 'Status', 'Rejection reason', 'Recurring', 'Submitted by', 'Approved by'],
        rows.map((e) => [e.expenseDate, e.description, e.vendor, enumLabel(e.category), e.projectName, e.amount, e.taxAmount, e.currency, enumLabel(e.status), e.rejectionReason, e.isRecurring ? 'Yes' : 'No', e.createdBy?.name, e.approvedBy?.name]),
      );
    } catch (err) {
      toast.error("Couldn't export expenses", { description: apiErrorMessage(err) });
    } finally {
      setExporting(false);
    }
  };

  const maxCat = Math.max(1, ...(summary.data?.byCategory.map((c) => Number(c.amount)) ?? [1]));
  const statusTotal = (s: string) => summary.data?.byStatus.find((x) => x.status === s);

  return (
    <>
      <PageHeader
        title="Expenses"
        description="Company spend with approvals. Approved and paid expenses count towards reports and project profitability."
        actions={
          <>
            <Button variant="outline" onClick={exportCsv} loading={exporting} disabled={!list.data?.items.length}>
              <Download className="size-4" /> Export CSV
            </Button>
            {can('expenses.create') && (
              <Button onClick={() => setSp((p) => (p.set('new', '1'), p))}>
                <Plus className="size-4" /> Add expense
              </Button>
            )}
          </>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle>By category</CardTitle>
          </CardHeader>
          <CardContent>
            {summary.isLoading ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-5 w-full" />
                ))}
              </div>
            ) : !summary.data?.byCategory.length ? (
              <p className="text-sm text-muted-foreground">No expenses for these filters.</p>
            ) : (
              <ul className="space-y-2">
                {summary.data.byCategory.map((c) => (
                  <li key={c.category}>
                    <button type="button" className="w-full text-left" onClick={() => setFilter('category', filters.category === c.category ? undefined : c.category)}>
                      <div className="flex justify-between text-sm">
                        <span>
                          {enumLabel(c.category)} <span className="text-xs text-muted-foreground">({c.count})</span>
                        </span>
                        <span className="tabular-nums">{formatCurrency(c.amount, currency)}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-muted">
                        <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(Number(c.amount) / maxCat) * 100}%` }} />
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wallet className="size-4" /> Status
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {EXPENSE_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                className="flex w-full items-center justify-between rounded-md px-1 py-0.5 hover:bg-muted"
                onClick={() => setFilter('status', filters.status === s ? undefined : s)}
              >
                <StatusBadge status={s} />
                <span className="tabular-nums">
                  {formatCurrency(statusTotal(s)?.amount ?? '0', currency)} <span className="text-xs text-muted-foreground">({statusTotal(s)?.count ?? 0})</span>
                </span>
              </button>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <Input aria-label="Search expenses" placeholder="Search description or vendor…" leading={<Search className="size-4" />} value={search} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
        <Select aria-label="Category" value={filters.category ?? ''} onChange={(e) => setFilter('category', e.target.value || undefined)} placeholder="All categories" options={enumOptions(EXPENSE_CATEGORIES, enumLabel)} />
        <Select aria-label="Status" value={filters.status ?? ''} onChange={(e) => setFilter('status', e.target.value || undefined)} placeholder="All statuses" options={enumOptions(EXPENSE_STATUSES, enumLabel)} />
        <Select
          aria-label="Project"
          value={filters.projectId ?? ''}
          onChange={(e) => setFilter('projectId', e.target.value || undefined)}
          placeholder={projects.isError ? 'Projects unavailable' : 'All projects'}
          disabled={projects.isError}
          options={(projects.data?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
        />
        <div className="flex gap-2">
          <Input aria-label="From date" type="date" value={filters.from ?? ''} onChange={(e) => setFilter('from', e.target.value || undefined)} />
          <Input aria-label="To date" type="date" value={filters.to ?? ''} onChange={(e) => setFilter('to', e.target.value || undefined)} />
        </div>
      </div>

      <DataTable<ExpenseDto>
        label="Expenses"
        data={list.data}
        loading={list.isLoading || list.isFetching}
        error={list.error}
        onRetry={list.refetch}
        getRowId={(e) => e.id}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={
          <EmptyState
            icon={Receipt}
            title="No expenses found"
            description="Track software, cloud, travel and vendor costs — approvals keep spend under control."
            action={
              can('expenses.create') ? (
                <Button onClick={() => setSp((p) => (p.set('new', '1'), p))}>
                  <Plus className="size-4" /> Add expense
                </Button>
              ) : undefined
            }
          />
        }
        columns={[
          { id: 'expenseDate', header: 'Date', sortable: true, cell: (e) => formatDate(e.expenseDate) },
          {
            id: 'description',
            header: 'Description',
            cell: (e) => (
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium">
                  <span className="truncate">{e.description}</span>
                  {e.attachments.length > 0 && (
                    <Tooltip content={`${e.attachments.length} ${e.attachments.length === 1 ? 'receipt' : 'receipts'}`}>
                      <button
                        type="button"
                        aria-label={`View ${e.attachments.length} ${e.attachments.length === 1 ? 'receipt' : 'receipts'}`}
                        onClick={(ev) => (ev.stopPropagation(), setReceipts(e))}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded text-xs font-normal text-muted-foreground hover:text-foreground"
                      >
                        <Paperclip className="size-3.5" />
                        {e.attachments.length}
                      </button>
                    </Tooltip>
                  )}
                  {e.isRecurring && (
                    <Tooltip content="Recurring — automatic scheduling coming soon">
                      <Repeat className="size-3.5 shrink-0 text-muted-foreground" aria-label="Recurring" />
                    </Tooltip>
                  )}
                </div>
                {e.vendor && <div className="truncate text-xs text-muted-foreground">{e.vendor}</div>}
              </div>
            ),
          },
          { id: 'category', header: 'Category', sortable: true, hideOnMobile: true, cell: (e) => enumLabel(e.category) },
          { id: 'project', header: 'Project', hideOnMobile: true, cell: (e) => e.projectName ?? <span className="text-muted-foreground">Overhead</span> },
          { id: 'amount', header: 'Amount', sortable: true, align: 'right', cell: (e) => <span className="tabular-nums">{formatCurrency(e.amount, e.currency)}</span> },
          {
            id: 'status',
            header: 'Status',
            sortable: true,
            cell: (e) =>
              e.status === 'REJECTED' && e.rejectionReason ? (
                <div className="min-w-0">
                  <Tooltip content={`Rejected: ${e.rejectionReason}`}>
                    <span>
                      <StatusBadge status={e.status} />
                    </span>
                  </Tooltip>
                  <div className="mt-0.5 max-w-48 truncate text-xs text-muted-foreground" title={e.rejectionReason}>
                    {e.rejectionReason}
                  </div>
                </div>
              ) : (
                <StatusBadge status={e.status} />
              ),
          },
          { id: 'by', header: 'Submitted by', hideOnMobile: true, cell: (e) => e.createdBy?.name ?? '—' },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (e) => {
              const decide = canDecide(e);
              const items = [
                can('expenses.update') && e.status !== 'PAID' && { key: 'edit', label: 'Edit', icon: Pencil, onSelect: () => setEditing(e) },
                (e.attachments.length > 0 || canAttach(e)) && {
                  key: 'receipts',
                  label: e.attachments.length ? `Receipts (${e.attachments.length})` : 'Add receipts',
                  icon: Paperclip,
                  onSelect: () => setReceipts(e),
                },
                decide && (e.status === 'SUBMITTED' || e.status === 'REJECTED') && { key: 'approve', label: 'Approve', icon: Check, onSelect: () => setPending({ action: 'approve', expense: e }) },
                decide && (e.status === 'SUBMITTED' || e.status === 'APPROVED') && { key: 'reject', label: 'Reject', icon: X, onSelect: () => (setReason(''), setPending({ action: 'reject', expense: e })) },
                can('expenses.approve') && e.status === 'APPROVED' && { key: 'paid', label: 'Mark as paid', icon: Wallet, onSelect: () => setPending({ action: 'mark-paid', expense: e }) },
                can('expenses.delete') && ((e.status !== 'APPROVED' && e.status !== 'PAID') || me?.isOwner) && { key: 'delete', label: 'Delete', icon: Trash, destructive: true, onSelect: () => setPending({ action: 'delete', expense: e }) },
              ].filter(Boolean) as { key: string; label: string; icon: typeof Check; destructive?: boolean; onSelect: () => void }[];
              if (!items.length) {
                return can('expenses.approve') && isMine(e) && e.status === 'SUBMITTED' ? <span className="text-xs text-muted-foreground">Awaiting another approver</span> : null;
              }
              return (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${e.description}`} onClick={(ev) => ev.stopPropagation()}>
                      <Ellipsis className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {items.map((it, i) => (
                      <Fragment key={it.key}>
                        {it.destructive && i > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuItem destructive={it.destructive} onSelect={it.onSelect}>
                          <it.icon /> {it.label}
                        </DropdownMenuItem>
                      </Fragment>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            },
          },
        ]}
      />
      <p className="mt-3 text-xs text-muted-foreground">
        You can't approve your own expenses unless you're the company owner. Recurring expenses are flagged for reporting; automatic scheduling is coming soon.
      </p>

      <ExpenseDialog open={dialogOpen} onOpenChange={closeDialog} expense={editing} />
      <ExpenseReceiptsDialog expense={receipts} onOpenChange={(o) => !o && setReceipts(null)} />
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title={
          pending
            ? { approve: 'Approve expense?', reject: 'Reject expense?', 'mark-paid': 'Mark expense as paid?', delete: 'Delete expense?' }[pending.action]
            : ''
        }
        description={pending ? `${pending.expense.description} · ${formatCurrency(pending.expense.amount, pending.expense.currency)}` : undefined}
        confirmLabel={pending ? { approve: 'Approve', reject: 'Reject', 'mark-paid': 'Mark as paid', delete: 'Delete' }[pending.action] : 'Confirm'}
        destructive={pending?.action === 'reject' || pending?.action === 'delete'}
        onConfirm={() => {
          if (pending?.action === 'reject' && !reason.trim()) {
            toast.error('A reason is required to reject');
            throw new Error('reason required');
          }
          return runAction();
        }}
      >
        {pending?.action === 'reject' && <Input aria-label="Rejection reason" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}
      </ConfirmDialog>
    </>
  );
}
