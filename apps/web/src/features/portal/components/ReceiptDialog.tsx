import { Printer } from 'lucide-react';
import { enumLabel, type PortalPaymentDto } from '@splec/shared';
import { formatCurrency, formatDate } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { usePortal } from '../lib';

const RECEIPT_PRINT_CSS = `
@media print {
  @page { size: A5; margin: 10mm; }
  body * { visibility: hidden !important; }
  #portal-receipt, #portal-receipt * { visibility: visible !important; }
  #portal-receipt { position: fixed; inset: 0; padding: 0; color: #000 !important; background: #fff !important; }
}`;

/** Printable payment receipt (from the client's payment history). */
export function ReceiptDialog({ payment, onOpenChange }: { payment: PortalPaymentDto | null; onOpenChange: (open: boolean) => void }) {
  const me = usePortal();
  return (
    <Dialog open={!!payment} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <style>{RECEIPT_PRINT_CSS}</style>
        <DialogHeader>
          <DialogTitle>Payment receipt</DialogTitle>
          <DialogDescription>Keep this for your records.</DialogDescription>
        </DialogHeader>
        {payment && (
          <div id="portal-receipt" className="space-y-5 rounded-xl border bg-card p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Received by</p>
                <p className="font-semibold">{me.company.name}</p>
                {me.company.email && <p className="text-sm text-muted-foreground">{me.company.email}</p>}
              </div>
              <div className="text-right">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Receipt</p>
                <p className="font-mono text-sm">{payment.receiptNumber ?? '—'}</p>
              </div>
            </div>
            <div className="rounded-lg bg-subtle p-4 text-center">
              <p className="text-xs text-muted-foreground">Amount received</p>
              <p className="text-3xl font-semibold tabular-nums">{formatCurrency(payment.amount, payment.currency)}</p>
              {payment.status === 'REFUNDED' && (
                <Badge variant="neutral" className="mt-2">
                  Refunded
                </Badge>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Received from</dt>
                <dd className="font-medium">{me.client.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Date</dt>
                <dd className="font-medium">{formatDate(payment.receivedAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Method</dt>
                <dd className="font-medium">{enumLabel(payment.method)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Against invoice</dt>
                <dd className="font-medium">{payment.invoice?.number ?? '—'}</dd>
              </div>
              {payment.reference && (
                <div className="col-span-2">
                  <dt className="text-xs text-muted-foreground">Reference</dt>
                  <dd className="break-all font-medium">{payment.reference}</dd>
                </div>
              )}
            </dl>
            <p className="text-xs text-muted-foreground">This is a computer-generated receipt and does not require a signature.</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={() => window.print()}>
            <Printer /> Print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
