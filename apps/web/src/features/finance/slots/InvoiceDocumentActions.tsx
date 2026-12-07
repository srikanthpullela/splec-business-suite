import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Download, Mail } from 'lucide-react';
import { documentPdfFilename, emailDocumentSchema, type EmailDocumentResultDto } from '@splec/shared';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { downloadFile } from '@/features/quotes/download';
import { api, apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useInvoice } from '../api';

/**
 * Invoice document actions (Quotes & PDF module): server-generated PDF download and emailing the
 * issued invoice with the PDF attached.
 */
export function InvoiceDocumentActions({
  invoiceId,
  invoiceNumber,
  status,
}: {
  invoiceId: string;
  invoiceNumber: string;
  status: string;
}) {
  const { can } = useAuth();
  const invoice = useInvoice(invoiceId);
  const [downloading, setDownloading] = useState(false);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | undefined>();
  const clientEmail = invoice.data?.client.email ?? '';
  const draft = status === 'DRAFT';
  const email = useMutation({
    mutationFn: (body: { to?: string; message?: string | null }) =>
      api.post<EmailDocumentResultDto>(`/invoices/${invoiceId}/email`, body),
  });

  useEffect(() => {
    if (!open) return;
    setTo(clientEmail);
    setMessage('');
    setError(undefined);
  }, [open, clientEmail]);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadFile(
        `/invoices/${invoiceId}/pdf`,
        draft ? 'Draft-invoice.pdf' : documentPdfFilename(invoiceNumber),
      );
    } catch (e) {
      toast.error("Couldn't download the PDF", { description: apiErrorMessage(e) });
    } finally {
      setDownloading(false);
    }
  };

  const send = async () => {
    const parsed = emailDocumentSchema.safeParse({ to, message });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the recipient');
      return;
    }
    setError(undefined);
    try {
      const res = await email.mutateAsync(parsed.data);
      if (res.emailStatus === 'SENT')
        toast.success(`Invoice emailed to ${res.recipient}`, { description: 'The PDF was attached.' });
      else if (res.emailStatus === 'NOT_CONFIGURED')
        toast.warning('Email is not configured', {
          description:
            "Outgoing email isn't set up on this server, so nothing was sent. Download the PDF and send it yourself.",
        });
      else
        toast.error("The email couldn't be sent", {
          description: 'Please try again later, or download the PDF and send it yourself.',
        });
      setOpen(false);
    } catch (e) {
      if (isApiError(e) && e.code === 'NO_RECIPIENT') setError(e.message);
      toast.error("Couldn't email the invoice", { description: apiErrorMessage(e) });
    }
  };

  return (
    <>
      <Button variant="outline" onClick={download} loading={downloading}>
        <Download className="size-4" /> Download PDF
      </Button>
      {!draft && can('invoices.issue') && (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Mail className="size-4" /> Email
        </Button>
      )}
      <Dialog open={open} onOpenChange={(o) => !email.isPending && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Email invoice {invoiceNumber}</DialogTitle>
            <DialogDescription>
              The client receives the invoice as a PDF attachment, with your company email as the reply-to
              address.
            </DialogDescription>
          </DialogHeader>
          <FormField
            label="Recipient"
            error={error}
            description={
              clientEmail
                ? 'Prefilled with the client email — change it to send elsewhere.'
                : "Leave empty to use the client's primary contact, if one has an email."
            }
          >
            <Input
              type="email"
              autoComplete="email"
              placeholder="accounts@client.com"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </FormField>
          <FormField label="Message" description="Optional — shown above the invoice summary.">
            <Textarea
              rows={4}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Hi, please find our invoice attached…"
            />
          </FormField>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={email.isPending}>
              Cancel
            </Button>
            <Button onClick={send} loading={email.isPending}>
              <Mail className="size-4" /> Send email
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
