import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Banknote, CreditCard, Download, Search, Undo2 } from 'lucide-react';
import { PAYMENT_METHODS, enumLabel, type PaymentDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { formatCurrency, formatDate } from '@/lib/utils';
import { fetchAllPages, usePayments, useRefundPayment } from './api';
import { RecordPaymentDialog } from './components/RecordPaymentDialog';
import { downloadCsv } from './utils';

export default function PaymentsPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const { params, filter, setFilter, setSearch, setPage, setPageSize } = useListParams();
  const method = filter('method');
  const from = filter('from');
  const to = filter('to');
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const list = usePayments({ page: params.page, pageSize: params.pageSize, q: params.q, method, from, to });
  const refund = useRefundPayment();
  const [refunding, setRefunding] = useState<PaymentDto | null>(null);
  const [reason, setReason] = useState('');
  const recordOpen = sp.get('new') === '1';
  const setRecordOpen = (o: boolean) =>
    setSp((p) => {
      if (o) p.set('new', '1');
      else p.delete('new');
      return p;
    });

  const [exporting, setExporting] = useState(false);
  const exportCsv = async () => {
    setExporting(true);
    let rows: PaymentDto[];
    try {
      rows = await fetchAllPages<PaymentDto>('/payments', { q: params.q, method, from, to });
    } catch (e) {
      toast.error("Couldn't export payments", { description: apiErrorMessage(e) });
      return;
    } finally {
      setExporting(false);
    }
    downloadCsv(
      `payments-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Receipt', 'Received', 'Client', 'Invoice', 'Method', 'Reference', 'Amount', 'Currency', 'Status'],
      rows.map((p) => [p.receiptNumber, p.receivedAt.slice(0, 10), p.clientName, p.invoiceNumber, enumLabel(p.method), p.reference, p.amount, p.currency, enumLabel(p.status)]),
    );
  };

  return (
    <>
      <PageHeader
        title="Payments"
        description="Payments received against invoices, with auto-numbered receipts."
        actions={
          <>
            <Button variant="outline" onClick={exportCsv} loading={exporting} disabled={!list.data?.items.length}>
              <Download className="size-4" /> Export CSV
            </Button>
            {can('payments.record') && (
              <Button onClick={() => setRecordOpen(true)}>
                <Banknote className="size-4" /> Record payment
              </Button>
            )}
          </>
        }
      />
      <Alert variant="info" className="mb-4" title="Manual recording">
        Record bank transfers, UPI, cheques and cash here. Online collection via Razorpay / Cashfree / Stripe with automatic reconciliation arrives in Phase 3.
      </Alert>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input aria-label="Search payments" placeholder="Receipt, reference, invoice, client…" leading={<Search className="size-4" />} value={search} onChange={(e) => setSearchInput(e.target.value)} />
        <Select aria-label="Method" value={method ?? ''} onChange={(e) => setFilter('method', e.target.value || undefined)} placeholder="All methods" options={enumOptions(PAYMENT_METHODS, enumLabel)} />
        <Input aria-label="From date" type="date" value={from ?? ''} onChange={(e) => setFilter('from', e.target.value || undefined)} />
        <Input aria-label="To date" type="date" value={to ?? ''} onChange={(e) => setFilter('to', e.target.value || undefined)} />
      </div>

      <DataTable<PaymentDto>
        label="Payments"
        data={list.data}
        loading={list.isLoading || list.isFetching}
        error={list.error}
        onRetry={list.refetch}
        getRowId={(p) => p.id}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={<EmptyState icon={CreditCard} title="No payments found" description="Payments you record against issued invoices appear here." />}
        columns={[
          { id: 'receipt', header: 'Receipt', cell: (p) => <span className="font-medium tabular-nums">{p.receiptNumber ?? '—'}</span> },
          { id: 'receivedAt', header: 'Date', cell: (p) => formatDate(p.receivedAt) },
          { id: 'client', header: 'Client', hideOnMobile: true, cell: (p) => p.clientName ?? '—' },
          {
            id: 'invoice',
            header: 'Invoice',
            cell: (p) =>
              p.invoiceId ? (
                <Link className="text-primary hover:underline" to={`/finance/invoices/${p.invoiceId}`} onClick={(e) => e.stopPropagation()}>
                  {p.invoiceNumber}
                </Link>
              ) : (
                '—'
              ),
          },
          { id: 'method', header: 'Method', hideOnMobile: true, cell: (p) => enumLabel(p.method) + (p.reference ? ` · ${p.reference}` : '') },
          { id: 'amount', header: 'Amount', align: 'right', cell: (p) => <span className="tabular-nums">{formatCurrency(p.amount, p.currency)}</span> },
          { id: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (p) =>
              p.status === 'SUCCEEDED' && can('payments.refund') ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setReason('');
                    setRefunding(p);
                  }}
                >
                  <Undo2 className="size-3.5" /> Refund
                </Button>
              ) : null,
          },
        ]}
      />

      <RecordPaymentDialog open={recordOpen} onOpenChange={setRecordOpen} />
      <ConfirmDialog
        open={!!refunding}
        onOpenChange={(o) => !o && setRefunding(null)}
        title={`Record refund of ${refunding ? formatCurrency(refunding.amount, refunding.currency) : ''}?`}
        description={`Marks ${refunding?.receiptNumber ?? 'the payment'} as refunded and restores the balance on ${refunding?.invoiceNumber ?? 'its invoice'}. No money is moved by the app.`}
        confirmLabel="Record refund"
        destructive
        onConfirm={() =>
          refund
            .mutateAsync({ id: refunding!.id, reason: reason || undefined })
            .then(() => toast.success('Refund recorded'))
            .catch((e) => {
              toast.error("Couldn't record refund", { description: apiErrorMessage(e) });
              throw e;
            })
        }
      >
        <Input aria-label="Refund reason" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </ConfirmDialog>
    </>
  );
}
