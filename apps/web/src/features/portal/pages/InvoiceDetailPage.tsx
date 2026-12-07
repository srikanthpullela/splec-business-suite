import { Link, useParams } from 'react-router';
import { Printer, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { documentPdfFilename, enumLabel, type PortalPaymentDto } from '@splec/shared';
import { isApiError } from '@/lib/api';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { usePortalInvoice } from '../api';
import { PayNowButton } from '../components/PayNowButton';
import { DownloadPdfButton } from '../components/DownloadPdfButton';
import { DOCUMENT_PRINT_CSS, InvoiceDocument } from '../components/InvoiceDocument';
import { InvoiceStatusBadge, PortalPageHeader } from '../components/primitives';
import { ReceiptDialog } from '../components/ReceiptDialog';
import { usePortal, usePortalTitle } from '../lib';

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const me = usePortal();
  const q = usePortalInvoice(id);
  const inv = q.data;
  const [receipt, setReceipt] = useState<PortalPaymentDto | null>(null);
  usePortalTitle(inv ? `Invoice ${inv.number}` : 'Invoice');

  if (q.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-[480px] w-full rounded-xl" />
      </div>
    );
  }
  if (q.error || !inv) {
    return (
      <Card>
        {isApiError(q.error) && q.error.status === 404 ? (
          <EmptyState
            title="This invoice isn’t available"
            description="It may have been cancelled or replaced. Your current invoices are listed on the invoices page."
            action={
              <Button asChild variant="outline">
                <Link to="/portal/invoices">All invoices</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        )}
      </Card>
    );
  }

  return (
    <>
      <style>{DOCUMENT_PRINT_CSS}</style>
      <PortalPageHeader
        back={{ to: '/portal/invoices', label: 'All invoices' }}
        title={inv.number}
        meta={<InvoiceStatusBadge invoice={inv} />}
        description={`Issued ${formatDate(inv.issueDate)} · due ${formatDate(inv.dueDate)}`}
        actions={
          <>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> Print
            </Button>
            <DownloadPdfButton path={`/portal/invoices/${inv.id}/pdf`} fallbackName={documentPdfFilename(inv.number)} />
            {inv.canPay && <PayNowButton invoiceId={inv.id} size="md" label={`Pay ${formatCurrency(inv.balanceDue, inv.currency)}`} />}
          </>
        }
      />

      {inv.isOverdue && inv.canPay && (
        <Alert variant="warning" className="mb-4 print:hidden" title="This invoice is past its due date">
          Please pay the balance of {formatCurrency(inv.balanceDue, inv.currency)} at your earliest convenience
          {me.company.email ? `, or contact ${me.company.email} if you have any questions` : ''}.
        </Alert>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div id="portal-doc" className="min-w-0">
          <InvoiceDocument inv={inv} logoUrl={me.company.logoUrl} />
        </div>

        <div className="space-y-6 print:hidden">
          <Card>
            <CardHeader>
              <CardTitle>Payment summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <dl className="grid grid-cols-2 gap-y-2">
                <dt className="text-muted-foreground">Invoice total</dt>
                <dd className="text-right tabular-nums">{formatCurrency(inv.total, inv.currency)}</dd>
                <dt className="text-muted-foreground">Paid</dt>
                <dd className="text-right tabular-nums">{formatCurrency(inv.amountPaid, inv.currency)}</dd>
                <dt className="font-medium">Balance due</dt>
                <dd className={cn('text-right font-semibold tabular-nums', Number(inv.balanceDue) > 0 && inv.isOverdue && 'text-destructive')}>
                  {formatCurrency(inv.balanceDue, inv.currency)}
                </dd>
              </dl>
              {inv.canPay && <PayNowButton invoiceId={inv.id} size="md" className="w-full" />}
              {inv.payments.length === 0 ? (
                <p className="text-muted-foreground">No payments recorded yet.</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {inv.payments.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-2 p-3">
                      <div className="min-w-0">
                        <p className={cn('font-medium tabular-nums', p.status === 'REFUNDED' && 'text-muted-foreground line-through')}>{formatCurrency(p.amount, p.currency)}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDate(p.receivedAt)} · {enumLabel(p.method)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {p.status === 'REFUNDED' ? <Badge variant="neutral">Refunded</Badge> : <Badge variant="success">Received</Badge>}
                        <Button variant="link" size="sm" className="h-auto text-xs" onClick={() => setReceipt(p)}>
                          <ReceiptText className="size-3.5" /> Receipt
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {(me.company.email || me.company.phone) && (
            <p className="px-1 text-xs text-muted-foreground">
              Questions about this invoice? Contact {me.company.name}
              {me.company.email ? ` at ${me.company.email}` : ''}
              {me.company.phone ? `${me.company.email ? ' or' : ' at'} ${me.company.phone}` : ''}.
            </p>
          )}
        </div>
      </div>
      <ReceiptDialog payment={receipt} onOpenChange={(o) => !o && setReceipt(null)} />
    </>
  );
}
