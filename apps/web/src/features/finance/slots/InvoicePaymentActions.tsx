import { useState } from 'react';
import { Link } from 'react-router';
import { ExternalLink, LinkIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { PayLinkDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatDate } from '@/lib/utils';
import { CopyButton } from '@/features/integrations/razorpay/CopyButton';
import { useCreatePayLink, useRazorpayStatus, useRevokePayLinks } from '@/features/integrations/razorpay/api';
import { useInvoice } from '../api';

const PAYABLE = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'];

/**
 * Invoice detail slot: creates a public payment link (/pay/:token) the client can open without an account,
 * and tells staff whether online payment (Razorpay) is available on it.
 */
export function InvoicePaymentActions({
  invoiceId,
  invoiceNumber,
  status,
  balanceDue,
}: {
  invoiceId: string;
  invoiceNumber: string;
  status: string;
  balanceDue: string;
}) {
  const { can } = useAuth();
  const invoice = useInvoice(invoiceId);
  const create = useCreatePayLink();
  const revoke = useRevokePayLinks();
  const [link, setLink] = useState<PayLinkDto | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  // Admins also see whether Razorpay webhooks are arriving (the safety net when a client closes the page).
  const gateway = useRazorpayStatus(!!link?.online && can('integrations.view'));
  const webhooksMissing = !!gateway.data?.connected && !gateway.data.lastValidWebhookAt;

  if (!PAYABLE.includes(status) || !can('invoices.view') || !can('payments.record', 'invoices.issue'))
    return null;

  const currency = invoice.data?.currency ?? 'INR';
  const onCreate = () =>
    create
      .mutateAsync(invoiceId)
      .then(setLink)
      .catch((e) => toast.error("Couldn't create a payment link", { description: apiErrorMessage(e) }));

  return (
    <>
      <Button variant="outline" onClick={onCreate} loading={create.isPending}>
        {!create.isPending && <LinkIcon className="size-4" />} Payment link
      </Button>

      <Dialog open={!!link} onOpenChange={(o) => !o && setLink(null)}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Payment link for {invoiceNumber}</DialogTitle>
            <DialogDescription>
              Share this link with your client. They can view the invoice and pay the balance of{' '}
              {formatCurrency(balanceDue, currency)} without signing in.
            </DialogDescription>
          </DialogHeader>
          {link && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={link.url}
                  aria-label="Payment link"
                  className="font-mono text-xs"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <CopyButton value={link.url} />
              </div>
              <p className="text-xs text-muted-foreground">
                Valid until {formatDate(link.expiresAt)}. Each new link stays valid too (the 5 most recent per
                invoice); revoke them all if a link was shared by mistake.
              </p>
              {link.online ? (
                <Alert
                  variant="success"
                  title={`Online payment is on (Razorpay · ${link.online.mode === 'live' ? 'live' : 'test'} mode)`}
                >
                  Your client can pay by UPI, card, net banking or wallet. Payments are confirmed with
                  Razorpay and recorded on this invoice automatically.
                  {link.online.mode === 'test' && ' Test mode: no real money moves.'}
                </Alert>
              ) : (
                <Alert variant="info" title="Online payment isn't available on this link">
                  {link.onlineUnavailableReason ? `${link.onlineUnavailableReason} ` : ''}The link still works
                  — it shows the invoice and asks your client to contact you to pay.
                  {can('integrations.manage') && (
                    <>
                      {' '}
                      <Link to="/integrations/razorpay">Set up Razorpay</Link> to accept payments online.
                    </>
                  )}
                </Alert>
              )}
              {link.online && webhooksMissing && (
                <Alert variant="warning" title="Razorpay webhooks haven't arrived yet">
                  Payments are still confirmed when the client completes checkout, but finish the{' '}
                  <Link to="/integrations/razorpay">webhook setup</Link> so payments are recorded even if the
                  client closes the page early.
                </Alert>
              )}
            </div>
          )}
          <DialogFooter className="sm:justify-between">
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmRevoke(true)}
            >
              Revoke all links
            </Button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              {link && (
                <Button variant="outline" asChild>
                  <a href={link.url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="size-4" /> Open
                  </a>
                </Button>
              )}
              <Button onClick={() => setLink(null)}>Done</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        destructive
        title="Revoke all payment links?"
        confirmLabel="Revoke links"
        description={`Every payment link for ${invoiceNumber} stops working immediately, including links already shared. You can create a new link afterwards.`}
        onConfirm={() =>
          revoke
            .mutateAsync(invoiceId)
            .then(() => {
              setLink(null);
              toast.success('Payment links revoked');
            })
            .catch((e) => {
              toast.error("Couldn't revoke the links", { description: apiErrorMessage(e) });
              throw e;
            })
        }
      />
    </>
  );
}
