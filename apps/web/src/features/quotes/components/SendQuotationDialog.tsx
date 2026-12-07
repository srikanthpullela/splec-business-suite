import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, Send } from 'lucide-react';
import { sendQuotationSchema, type QuotationDetailDto, type SendQuotationResultDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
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
import { apiErrorMessage } from '@/lib/api';
import { useSendQuotation } from '../api';

/** Copies text to the clipboard with a toast; falls back to selecting nothing when the API is unavailable. */
export async function copyText(text: string, what = 'Link') {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
    return true;
  } catch {
    toast.error(`Couldn't copy the ${what.toLowerCase()}`, {
      description: 'Select the text and copy it manually.',
    });
    return false;
  }
}

export function CopyField({ value, label = 'Share link' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <Input
        aria-label={label}
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        className="font-mono text-xs"
      />
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          if (await copyText(value)) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }
        }}
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />} Copy
      </Button>
    </div>
  );
}

const EMAIL_OUTCOME: Record<
  SendQuotationResultDto['emailStatus'],
  { variant: 'success' | 'warning' | 'danger'; title: string; text: (r: SendQuotationResultDto) => string }
> = {
  SENT: {
    variant: 'success',
    title: 'Email sent',
    text: (r) => `Emailed to ${r.recipient} with the PDF attached and a link to accept or decline online.`,
  },
  NOT_CONFIGURED: {
    variant: 'warning',
    title: 'Email is not configured',
    text: () =>
      "Outgoing email isn't set up on this server, so nothing was emailed. Share the link below with the client (or download the PDF).",
  },
  NO_RECIPIENT: {
    variant: 'warning',
    title: 'No recipient email',
    text: () => 'This client has no email address on file. Share the link below with the client.',
  },
  FAILED: {
    variant: 'danger',
    title: "The email couldn't be sent",
    text: () => 'The quotation is marked as sent. Share the link below, or try sending again later.',
  },
};

export function SendQuotationDialog({
  quotation,
  open,
  onOpenChange,
}: {
  quotation: QuotationDetailDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const send = useSendQuotation();
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [result, setResult] = useState<SendQuotationResultDto | null>(null);
  const resend = quotation.status !== 'DRAFT';

  useEffect(() => {
    if (!open) return;
    setTo(quotation.defaultRecipient ?? '');
    setMessage('');
    setError(undefined);
    setResult(null);
  }, [open, quotation.defaultRecipient]);

  const submit = async () => {
    const parsed = sendQuotationSchema.safeParse({ to, message });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the recipient');
      return;
    }
    setError(undefined);
    try {
      const res = await send.mutateAsync({ id: quotation.id, ...parsed.data });
      setResult(res);
      toast.success(
        res.emailSent ? `Quotation sent to ${res.recipient}` : `Quotation ${quotation.number} marked as sent`,
      );
    } catch (e) {
      toast.error("Couldn't send the quotation", { description: apiErrorMessage(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !send.isPending && onOpenChange(o)}>
      <DialogContent>
        {!result ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {resend ? 'Send again' : 'Send'} {quotation.number}
              </DialogTitle>
              <DialogDescription>
                The client receives an email with the PDF attached and a secure link to review, accept or
                decline online — no account needed.
                {resend && ' The existing link keeps working.'}
              </DialogDescription>
            </DialogHeader>
            <FormField
              label="Recipient"
              error={error}
              description={
                quotation.defaultRecipient
                  ? `Defaults to ${quotation.client.primaryContact?.email === quotation.defaultRecipient ? `${quotation.client.primaryContact.name} (primary contact)` : 'the client email'}.`
                  : 'No email on file for this client — enter one, or leave empty and share the link yourself.'
              }
            >
              <Input
                type="email"
                autoComplete="email"
                placeholder="client@example.com"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </FormField>
            <FormField
              label="Message"
              description="Optional — appears above the quotation summary in the email."
            >
              <Textarea
                rows={4}
                maxLength={2000}
                placeholder="Hi, please find our quotation attached…"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </FormField>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={send.isPending}>
                Cancel
              </Button>
              <Button onClick={submit} loading={send.isPending}>
                <Send className="size-4" /> {resend ? 'Send again' : 'Send quotation'}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{result.emailSent ? 'Quotation sent' : 'Quotation marked as sent'}</DialogTitle>
              <DialogDescription>
                The client can open this link to view the quotation, download the PDF and accept or decline
                it.
              </DialogDescription>
            </DialogHeader>
            <Alert
              variant={EMAIL_OUTCOME[result.emailStatus].variant}
              title={EMAIL_OUTCOME[result.emailStatus].title}
            >
              {EMAIL_OUTCOME[result.emailStatus].text(result)}
            </Alert>
            <CopyField value={result.shareUrl} />
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
