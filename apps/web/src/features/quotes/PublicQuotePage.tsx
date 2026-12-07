import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleCheck, CircleX, Clock, Download, FileX, Link2Off, RotateCw } from 'lucide-react';
import { respondQuotationSchema, type PublicQuotationDto, type RespondQuotationInput } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiErrorMessage } from '@/lib/api';
import { formatCurrency, formatDate, initials } from '@/lib/utils';
import { QuotationDocument } from './components/QuotationDocument';

const BASE = '/api/v1/public/quotes';
const DEFAULT_BRAND = '#5b3fd9';

type ErrorBody = { message?: unknown; code?: string; details?: unknown; requestId?: string };

/** Unauthenticated JSON request (plain fetch — the share link is the only credential). */
async function publicRequest<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
    });
  } catch {
    throw new ApiError(0, 'Unable to reach the server. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
    });
  }
  if (!res.ok) {
    let err: ErrorBody | null = null;
    try {
      err = (await res.json()) as ErrorBody;
    } catch {
      err = null;
    }
    throw new ApiError(
      res.status,
      typeof err?.message === 'string' && err.message
        ? err.message
        : 'Something went wrong. Please try again.',
      {
        code: err?.code,
        details: err?.details,
        requestId: err?.requestId,
      },
    );
  }
  return (await res.json()) as T;
}

/** Brand colour or the default, with a text colour that stays readable on it. */
function brandColors(hex: string | null | undefined) {
  const bg = hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : DEFAULT_BRAND;
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(bg.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return { bg, fg: luminance > 0.45 ? '#111827' : '#ffffff' };
}

function Shell({ children, brand }: { children: ReactNode; brand?: string }) {
  return (
    <div className="min-h-dvh bg-subtle pb-24 sm:pb-0">
      <div className="h-1.5" style={{ background: brand ?? DEFAULT_BRAND }} />
      {children}
    </div>
  );
}

function CenteredState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Shell>
      <main className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-24 text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl border bg-card text-muted-foreground shadow-xs">
          {icon}
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {action}
      </main>
    </Shell>
  );
}

export default function PublicQuotePage() {
  const { token = '' } = useParams();
  const qc = useQueryClient();
  const key = ['public-quote', token] as const;
  const path = encodeURIComponent(token);
  const query = useQuery({
    queryKey: key,
    queryFn: () => publicRequest<PublicQuotationDto>(path),
    // Each load counts as a client view — don't refetch behind the client's back.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
  });
  const respond = useMutation({
    mutationFn: (body: RespondQuotationInput) => publicRequest<PublicQuotationDto>(`${path}/respond`, body),
    onSuccess: (data) => qc.setQueryData(key, data),
  });
  const [dialog, setDialog] = useState<'accept' | 'decline' | null>(null);
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [agree, setAgree] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>();
  const data = query.data;

  useEffect(() => {
    document.title = data ? `Quotation ${data.quotation.number} · ${data.company.displayName}` : 'Quotation';
  }, [data]);

  useEffect(() => {
    if (!dialog) return;
    setNameError(undefined);
    setAgree(false);
    setReason('');
  }, [dialog]);

  if (query.isLoading) {
    return (
      <Shell>
        <div className="mx-auto max-w-5xl space-y-4 px-4 py-6" aria-busy="true">
          <Skeleton className="h-14 w-72" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-[480px] w-full rounded-xl" />
        </div>
      </Shell>
    );
  }

  if (query.isError || !data) {
    const err = query.error;
    const status = err instanceof ApiError ? err.status : undefined;
    const code = err instanceof ApiError ? err.code : undefined;
    if (code === 'LINK_EXPIRED') {
      return (
        <CenteredState
          icon={<Clock className="size-6" />}
          title="This quotation link has expired"
          description="The quotation's validity period has ended. Please contact the sender for an updated quotation."
        />
      );
    }
    if (status === 404 || status === 400) {
      return (
        <CenteredState
          icon={<Link2Off className="size-6" />}
          title="This link isn't valid"
          description="It may have been replaced by a newer link or withdrawn by the sender. Please ask them for a new link."
        />
      );
    }
    return (
      <CenteredState
        icon={<FileX className="size-6" />}
        title={
          status === 0
            ? "Can't connect"
            : status === 429
              ? 'Too many requests'
              : "Couldn't load the quotation"
        }
        description={apiErrorMessage(err)}
        action={
          <Button variant="outline" onClick={() => query.refetch()}>
            <RotateCw className="size-4" /> Try again
          </Button>
        }
      />
    );
  }

  const { company, quotation: doc, canRespond, superseded } = data;
  const brand = brandColors(company.brandColor);
  const money = formatCurrency(doc.total, doc.currency);
  const contact = [company.email, company.phone].filter(Boolean).join(' · ');

  const submit = async (decision: 'ACCEPT' | 'REJECT') => {
    const parsed = respondQuotationSchema.safeParse({
      decision,
      name,
      reason: decision === 'REJECT' ? reason : undefined,
    });
    if (!parsed.success) {
      setNameError(
        parsed.error.issues.find((i) => i.path[0] === 'name')?.message ?? parsed.error.issues[0]?.message,
      );
      return;
    }
    try {
      await respond.mutateAsync(parsed.data);
      setDialog(null);
      toast.success(
        decision === 'ACCEPT' ? 'Quotation accepted — thank you!' : 'Your response has been recorded',
        { description: `${company.displayName} has been notified.` },
      );
    } catch (e) {
      toast.error("Your response couldn't be recorded", { description: apiErrorMessage(e) });
      if (e instanceof ApiError && e.status === 409) void query.refetch();
    }
  };

  let banner: ReactNode;
  if (superseded) {
    banner = (
      <Alert variant="warning" title="A newer version of this quotation has been issued">
        This version can no longer be accepted. Please use the most recent link {company.displayName} sent
        you.
      </Alert>
    );
  } else if (doc.status === 'ACCEPTED' || doc.status === 'CONVERTED') {
    banner = (
      <Alert variant="success" title="Accepted — thank you!">
        {doc.respondedByName ? `Accepted by ${doc.respondedByName}` : 'Accepted'}
        {doc.respondedAt ? ` on ${formatDate(doc.respondedAt)}` : ''}. {company.displayName} will be in touch
        with the next steps.
      </Alert>
    );
  } else if (doc.status === 'REJECTED') {
    banner = (
      <Alert variant="danger" title="Declined">
        {doc.respondedByName ? `Declined by ${doc.respondedByName}` : 'Declined'}
        {doc.respondedAt ? ` on ${formatDate(doc.respondedAt)}` : ''}
        {doc.rejectionReason ? ` — “${doc.rejectionReason}”` : ''}. Changed your mind? Contact{' '}
        {company.displayName} for a revised quotation.
      </Alert>
    );
  } else if (doc.status === 'EXPIRED') {
    banner = (
      <Alert variant="warning" title={`This quotation expired on ${formatDate(doc.validUntil)}`}>
        It can no longer be accepted. Please contact {company.displayName} for an updated quotation.
      </Alert>
    );
  } else if (canRespond) {
    banner = (
      <Alert variant="info" title={`Please review — valid until ${formatDate(doc.validUntil)}`}>
        Total {money}. Accept or decline below; {company.displayName} is notified straight away.
      </Alert>
    );
  }

  const actions = canRespond && (
    <>
      <Button variant="outline" onClick={() => setDialog('decline')}>
        <CircleX className="size-4" /> Decline
      </Button>
      <Button
        style={{ backgroundColor: brand.bg, color: brand.fg }}
        className="hover:opacity-90"
        onClick={() => setDialog('accept')}
      >
        <CircleCheck className="size-4" /> Accept quotation
      </Button>
    </>
  );

  return (
    <Shell brand={brand.bg}>
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-4">
          {company.logoUrl ? (
            <img src={company.logoUrl} alt="" className="size-10 shrink-0 rounded-lg border object-contain" />
          ) : (
            <div
              className="flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold"
              style={{ backgroundColor: brand.bg, color: brand.fg }}
              aria-hidden
            >
              {initials(company.displayName)}
            </div>
          )}
          <div className="min-w-0">
            <div className="truncate font-semibold">{company.displayName}</div>
            <div className="truncate text-xs text-muted-foreground">
              Quotation {doc.number} · {money}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={`${BASE}/${path}/pdf`} download>
                <Download className="size-4" /> <span className="hidden sm:inline">Download</span> PDF
              </a>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">{banner}</div>
          {actions && <div className="hidden shrink-0 gap-2 sm:flex">{actions}</div>}
        </div>
        <QuotationDocument doc={doc} />
        <p className="text-center text-xs text-muted-foreground">
          Questions about this quotation? Contact {company.legalName ?? company.displayName}
          {contact ? ` at ${contact}` : ''}.
        </p>
      </main>

      {actions && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t bg-background p-3 sm:hidden [&>button]:flex-1">
          {actions}
        </div>
      )}

      <Dialog
        open={dialog === 'accept'}
        onOpenChange={(o) => !respond.isPending && setDialog(o ? 'accept' : null)}
      >
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Accept quotation {doc.number}</DialogTitle>
            <DialogDescription>
              {doc.title} · {money}. Type your full name to confirm — it is recorded with your acceptance.
            </DialogDescription>
          </DialogHeader>
          <FormField label="Your full name" required error={nameError}>
            <Input
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </FormField>
          <label className="flex items-start gap-2.5 text-sm">
            <Checkbox className="mt-0.5" checked={agree} onCheckedChange={(v) => setAgree(v === true)} />
            <span>
              I have reviewed this quotation and accept it
              {doc.buyer.name ? ` on behalf of ${doc.buyer.name}` : ''}, including the payment terms and terms
              & conditions.
            </span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={respond.isPending}>
              Cancel
            </Button>
            <Button
              style={{ backgroundColor: brand.bg, color: brand.fg }}
              disabled={!agree || name.trim().length < 2}
              loading={respond.isPending}
              onClick={() => submit('ACCEPT')}
            >
              Accept quotation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={dialog === 'decline'}
        onOpenChange={(o) => !respond.isPending && setDialog(o ? 'decline' : null)}
      >
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Decline quotation {doc.number}</DialogTitle>
            <DialogDescription>
              Let {company.displayName} know you are not going ahead. A reason helps them send a better offer.
            </DialogDescription>
          </DialogHeader>
          <FormField label="Your full name" required error={nameError}>
            <Input
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </FormField>
          <FormField label="Reason" description="Optional">
            <Textarea
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Budget not approved this quarter"
            />
          </FormField>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={respond.isPending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={name.trim().length < 2}
              loading={respond.isPending}
              onClick={() => submit('REJECT')}
            >
              Decline quotation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Shell>
  );
}
