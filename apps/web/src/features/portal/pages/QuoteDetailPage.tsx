import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { CheckCircle2, Printer, XCircle } from 'lucide-react';
import { documentPdfFilename, type ClientQuotationDetailDto } from '@splec/shared';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatDate, formatDateTime, fullName } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { usePortalQuote, useRespondToQuote } from '../api';
import { QuotationDocument } from '@/features/quotes/components/QuotationDocument';
import { DownloadPdfButton } from '../components/DownloadPdfButton';
import { DOCUMENT_PRINT_CSS } from '../components/InvoiceDocument';
import { PortalPageHeader } from '../components/primitives';
import { QuoteStatusBadge } from '../components/QuoteStatusBadge';
import { usePortal, usePortalTitle } from '../lib';

const acceptSchema = z.object({
  name: z.string().trim().min(2, 'Type your full name to sign').max(120),
  agree: z.boolean().refine((v) => v, 'Please confirm to accept'),
});
const declineSchema = z.object({ reason: z.string().trim().max(1000, 'Keep it under 1,000 characters') });

export default function QuoteDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = usePortalQuote(id);
  const data = q.data;
  usePortalTitle(data ? `Quote ${data.quotation.number}` : 'Quote');

  if (q.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-[480px] w-full rounded-xl" />
      </div>
    );
  }
  if (q.error || !data) {
    return (
      <Card>
        {isApiError(q.error) && q.error.status === 404 ? (
          <EmptyState
            title="This quote isn’t available"
            description="It may have been withdrawn or replaced by a newer version."
            action={
              <Button asChild variant="outline">
                <Link to="/portal/quotes">All quotes</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        )}
      </Card>
    );
  }
  return <QuoteView id={id!} data={data} />;
}

function QuoteView({ id, data }: { id: string; data: ClientQuotationDetailDto }) {
  const me = usePortal();
  const qt = data.quotation;
  const [dialog, setDialog] = useState<'accept' | 'decline' | null>(null);

  return (
    <>
      <style>{DOCUMENT_PRINT_CSS}</style>
      <PortalPageHeader
        back={{ to: '/portal/quotes', label: 'All quotes' }}
        title={qt.title}
        meta={<QuoteStatusBadge status={qt.status} canRespond={data.canRespond} />}
        description={`${qt.number}${qt.version > 1 ? ` · version ${qt.version}` : ''} · valid until ${formatDate(qt.validUntil)}`}
        actions={
          <>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> Print
            </Button>
            <DownloadPdfButton path={`/portal/quotations/${id}/pdf`} fallbackName={documentPdfFilename(qt.number)} />
          </>
        }
      />

      <div className="mb-6 print:hidden">
        {data.canRespond ? (
          <Card className="border-primary/30 bg-primary-soft/40">
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-4 space-y-0">
              <div className="space-y-1">
                <CardTitle>Ready for your decision</CardTitle>
                <CardDescription>
                  Total {formatCurrency(qt.total, qt.currency)} · please respond by {formatDate(qt.validUntil)}.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setDialog('decline')}>
                  <XCircle /> Decline
                </Button>
                <Button onClick={() => setDialog('accept')}>
                  <CheckCircle2 /> Accept quote
                </Button>
              </div>
            </CardHeader>
          </Card>
        ) : qt.status === 'ACCEPTED' || qt.status === 'CONVERTED' ? (
          <Alert variant="success" title="Quote accepted">
            Accepted{qt.respondedByName ? ` by ${qt.respondedByName}` : ''}
            {qt.respondedAt ? ` on ${formatDateTime(qt.respondedAt)}` : ''}. {me.company.name} will be in touch about next steps.
          </Alert>
        ) : qt.status === 'REJECTED' ? (
          <Alert variant="info" title="Quote declined">
            Declined{qt.respondedByName ? ` by ${qt.respondedByName}` : ''}
            {qt.respondedAt ? ` on ${formatDateTime(qt.respondedAt)}` : ''}
            {qt.rejectionReason ? ` — “${qt.rejectionReason}”` : ''}.
          </Alert>
        ) : data.superseded ? (
          <Alert variant="info" title="A newer version is available">
            This quote has been revised. See <Link to="/portal/quotes">your quotes</Link> for the latest version.
          </Alert>
        ) : qt.status === 'EXPIRED' ? (
          <Alert variant="warning" title="This quote has expired">
            It was valid until {formatDate(qt.validUntil)}. Contact {me.company.name}
            {me.company.email ? ` at ${me.company.email}` : ''} for an updated quote.
          </Alert>
        ) : null}
      </div>

      <div id="portal-doc">
        <QuotationDocument doc={qt} />
      </div>

      <AcceptDialog id={id} total={formatCurrency(qt.total, qt.currency)} open={dialog === 'accept'} onOpenChange={(o) => setDialog(o ? 'accept' : null)} />
      <DeclineDialog id={id} open={dialog === 'decline'} onOpenChange={(o) => setDialog(o ? 'decline' : null)} />
    </>
  );
}

function AcceptDialog({ id, total, open, onOpenChange }: { id: string; total: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const me = usePortal();
  const { session } = useAuth();
  const respond = useRespondToQuote(id);
  const form = useForm<z.input<typeof acceptSchema>, unknown, z.output<typeof acceptSchema>>({
    resolver: zodResolver(acceptSchema),
    defaultValues: { name: fullName(session?.user) || me.user.name, agree: false },
  });
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = form;
  const agree = watch('agree');

  const onSubmit = handleSubmit(async (v) => {
    try {
      await respond.mutateAsync({ decision: 'ACCEPT', name: v.name });
      toast.success('Quote accepted', { description: `Thank you — ${me.company.name} has been notified.` });
      onOpenChange(false);
    } catch (e) {
      toast.error('Couldn’t accept the quote', { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !isSubmitting && onOpenChange(o)}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Accept this quote</DialogTitle>
          <DialogDescription>
            You’re accepting a total of {total} on behalf of {me.client.name}. Type your full name as your signature.
          </DialogDescription>
        </DialogHeader>
        <form id="accept-quote" onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="Full name" required error={errors.name?.message}>
            <Input autoComplete="name" {...register('name')} />
          </FormField>
          <label className="flex items-start gap-2.5 text-sm">
            <Checkbox checked={!!agree} onCheckedChange={(c) => setValue('agree', c === true, { shouldValidate: true })} className="mt-0.5" />
            <span>I have read the quote, including its terms, and accept it on behalf of {me.client.name}.</span>
          </label>
          {errors.agree?.message && <p className="text-xs font-medium text-destructive">{errors.agree.message}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" form="accept-quote" loading={isSubmitting}>
            Accept & sign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeclineDialog({ id, open, onOpenChange }: { id: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const me = usePortal();
  const respond = useRespondToQuote(id);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof declineSchema>, unknown, z.output<typeof declineSchema>>({ resolver: zodResolver(declineSchema), defaultValues: { reason: '' } });

  const onSubmit = handleSubmit(async (v) => {
    try {
      await respond.mutateAsync({ decision: 'REJECT', reason: v.reason || null });
      toast.success('Quote declined', { description: `${me.company.name} has been notified.` });
      onOpenChange(false);
    } catch (e) {
      toast.error('Couldn’t decline the quote', { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !isSubmitting && onOpenChange(o)}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Decline this quote</DialogTitle>
          <DialogDescription>Let {me.company.name} know why — it helps them send you a better proposal.</DialogDescription>
        </DialogHeader>
        <form id="decline-quote" onSubmit={onSubmit} noValidate>
          <FormField label="Reason" error={errors.reason?.message} description="Optional, but appreciated.">
            <Textarea rows={4} placeholder="e.g. Budget, timeline or scope doesn’t fit right now" {...register('reason')} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" form="decline-quote" variant="destructive" loading={isSubmitting}>
            Decline quote
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
