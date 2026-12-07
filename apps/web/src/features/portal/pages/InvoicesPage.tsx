import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FileText, ReceiptText } from 'lucide-react';
import { enumLabel, type PortalInvoiceDto, type PortalPaymentDto } from '@splec/shared';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePortalInvoices, usePortalPayments } from '../api';
import { PayNowButton } from '../components/PayNowButton';
import { InvoiceStatusBadge, PortalPageHeader } from '../components/primitives';
import { ReceiptDialog } from '../components/ReceiptDialog';
import { usePortal, usePortalTitle } from '../lib';

type Status = 'all' | 'open' | 'paid';
const STATUSES: Status[] = ['all', 'open', 'paid'];

export default function InvoicesPage() {
  const me = usePortal();
  usePortalTitle('Invoices');
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const status = (STATUSES as string[]).includes(sp.get('status') ?? '') ? (sp.get('status') as Status) : 'all';
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const q = usePortalInvoices({ page, pageSize: 20, status });
  const due = me.outstanding.find((o) => o.currency === me.currency) ?? me.outstanding[0];

  const set = (patch: Record<string, string | null>) =>
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  return (
    <>
      <PortalPageHeader title="Invoices" description={`Invoices from ${me.company.name} and your payment history.`} />

      {due && Number(due.amount) > 0 && (
        <Card className="mb-6 border-primary/30 bg-primary-soft/40">
          <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Outstanding balance</p>
              <p className="text-2xl font-semibold tabular-nums">{formatCurrency(due.amount, due.currency)}</p>
              <p className="text-xs text-muted-foreground">
                across {me.counts.unpaidInvoices} unpaid invoice{me.counts.unpaidInvoices === 1 ? '' : 's'}
              </p>
            </div>
            {status !== 'open' && (
              <Button variant="outline" onClick={() => set({ status: 'open', page: null })}>
                Show unpaid invoices
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>All invoices</CardTitle>
          <Tabs value={status} onValueChange={(v) => set({ status: v === 'all' ? null : v, page: null })}>
            <TabsList variant="pill">
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="open">Unpaid</TabsTrigger>
              <TabsTrigger value="paid">Paid</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent className="px-0 pb-0 sm:px-5 sm:pb-5">
          <DataTable<PortalInvoiceDto>
            label="Invoices"
            data={q.data}
            loading={q.isLoading}
            error={q.error}
            onRetry={() => void q.refetch()}
            getRowId={(i) => i.id}
            onRowClick={(i) => navigate(`/portal/invoices/${i.id}`)}
            onPageChange={(p) => set({ page: String(p) })}
            emptyState={
              <EmptyState
                icon={FileText}
                title={status === 'open' ? 'No unpaid invoices' : status === 'paid' ? 'No paid invoices yet' : 'No invoices yet'}
                description={status === 'open' ? 'You’re all paid up. Thank you!' : 'Invoices from us will appear here once they’re issued.'}
                compact
              />
            }
            columns={[
              {
                id: 'number',
                header: 'Invoice',
                cell: (i) => (
                  <div className="min-w-0">
                    <Link to={`/portal/invoices/${i.id}`} className="font-medium hover:text-primary" onClick={(e) => e.stopPropagation()}>
                      {i.number}
                    </Link>
                    {i.projectName && <p className="truncate text-xs text-muted-foreground">{i.projectName}</p>}
                  </div>
                ),
              },
              { id: 'issueDate', header: 'Issued', hideOnMobile: true, cell: (i) => formatDate(i.issueDate) },
              {
                id: 'dueDate',
                header: 'Due',
                hideOnMobile: true,
                cell: (i) => <span className={cn(i.isOverdue && 'font-medium text-destructive')}>{formatDate(i.dueDate)}</span>,
              },
              { id: 'total', header: 'Amount', align: 'right', hideOnMobile: true, cell: (i) => <span className="tabular-nums">{formatCurrency(i.total, i.currency)}</span> },
              {
                id: 'balance',
                header: 'Balance',
                align: 'right',
                cell: (i) => <span className="font-medium tabular-nums">{formatCurrency(i.balanceDue, i.currency)}</span>,
              },
              { id: 'status', header: 'Status', cell: (i) => <InvoiceStatusBadge invoice={i} /> },
              {
                id: 'pay',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                cell: (i) =>
                  Number(i.balanceDue) > 0 && i.status !== 'PAID' ? (
                    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
                      <PayNowButton invoiceId={i.id} />
                    </span>
                  ) : null,
              },
            ]}
          />
        </CardContent>
      </Card>

      <PaymentHistory />
    </>
  );
}

function PaymentHistory() {
  const [page, setPage] = useState(1);
  const q = usePortalPayments({ page, pageSize: 10 });
  const [receipt, setReceipt] = useState<PortalPaymentDto | null>(null);
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Payment history</CardTitle>
        <CardDescription>Payments we’ve received from you, with receipts.</CardDescription>
      </CardHeader>
      <CardContent className="px-0 pb-0 sm:px-5 sm:pb-5">
        <DataTable<PortalPaymentDto>
          label="Payments"
          data={q.data}
          loading={q.isLoading}
          error={q.error}
          onRetry={() => void q.refetch()}
          getRowId={(p) => p.id}
          onPageChange={setPage}
          emptyState={<EmptyState icon={ReceiptText} title="No payments yet" description="Payments you make will be listed here with a receipt." compact />}
          columns={[
            { id: 'date', header: 'Date', cell: (p) => formatDate(p.receivedAt) },
            { id: 'receipt', header: 'Receipt', hideOnMobile: true, cell: (p) => <span className="font-mono text-xs">{p.receiptNumber ?? '—'}</span> },
            {
              id: 'invoice',
              header: 'Invoice',
              hideOnMobile: true,
              cell: (p) =>
                p.invoice ? (
                  <Link to={`/portal/invoices/${p.invoice.id}`} className="hover:text-primary">
                    {p.invoice.number}
                  </Link>
                ) : (
                  '—'
                ),
            },
            { id: 'method', header: 'Method', hideOnMobile: true, cell: (p) => enumLabel(p.method) },
            {
              id: 'amount',
              header: 'Amount',
              align: 'right',
              cell: (p) => <span className={cn('font-medium tabular-nums', p.status === 'REFUNDED' && 'text-muted-foreground line-through')}>{formatCurrency(p.amount, p.currency)}</span>,
            },
            {
              id: 'status',
              header: 'Status',
              cell: (p) => (p.status === 'REFUNDED' ? <Badge variant="neutral">Refunded</Badge> : <StatusBadge status={p.status} label="Received" />),
            },
            {
              id: 'view',
              header: <span className="sr-only">Receipt</span>,
              align: 'right',
              cell: (p) => (
                <Button variant="ghost" size="sm" onClick={() => setReceipt(p)}>
                  <ReceiptText /> Receipt
                </Button>
              ),
            },
          ]}
        />
      </CardContent>
      <ReceiptDialog payment={receipt} onOpenChange={(o) => !o && setReceipt(null)} />
    </Card>
  );
}
