import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, LinkIcon, LockKeyhole, Mail, Phone, RefreshCw, ShieldCheck } from 'lucide-react';
import type { PublicPayInvoiceDto, PublicPayVerifyResultDto } from '@splec/shared';
import { ElqyraMark } from '@/components/brand';
import { Alert } from '@/components/ui/alert';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, apiErrorMessage } from '@/lib/api';
import { cn, formatCurrency, formatDate, pluralize } from '@/lib/utils';
import { publicPayApi, publicPayKeys } from './api';
import { loadRazorpayCheckout, type RazorpaySuccessResponse } from './razorpay-checkout';

type Phase =
  | { kind: 'idle'; notice?: string }
  | { kind: 'starting' }
  | { kind: 'checkout' }
  | { kind: 'verifying' }
  | { kind: 'paid'; result: PublicPayVerifyResultDto }
  | { kind: 'pending'; result: PublicPayVerifyResultDto }
  | { kind: 'unconfirmed'; response: RazorpaySuccessResponse; message: string }
  | { kind: 'error'; message: string; paymentId?: string };

type Company = PublicPayInvoiceDto['company'];

/** Black or white text, whichever reads better on the company's brand colour. */
function textOn(hex: string): string {
  let h = hex.slice(1);
  if (h.length <= 4) h = h.slice(0, 3).replace(/./g, (c) => c + c);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.4 ? '#111827' : '#ffffff';
}

function initialsOf(name: string) {
  const words = name.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase();
}

/**
 * Public invoice payment page (`/pay/:token`) — no account needed. Online payment runs in Razorpay's hosted
 * Checkout; Elqyra only records the payment after confirming it server-side, so this page never shows
 * "paid" on the browser's word alone.
 */
export default function PublicPayPage() {
  const { token = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: publicPayKeys.invoice(token),
    queryFn: ({ signal }) => publicPayApi.invoice(token, signal),
    retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    refetchOnWindowFocus: false,
    enabled: !!token,
  });
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const lastFailure = useRef<string | null>(null);
  const data = q.data;

  useEffect(() => {
    document.title = data ? `Pay ${data.invoice.number} · ${data.company.name}` : 'Pay invoice';
  }, [data]);

  const reload = () => qc.invalidateQueries({ queryKey: publicPayKeys.invoice(token) });

  async function verify(response: RazorpaySuccessResponse) {
    setPhase({ kind: 'verifying' });
    try {
      const result = await publicPayApi.verify(token, {
        razorpay_order_id: response.razorpay_order_id,
        razorpay_payment_id: response.razorpay_payment_id,
        razorpay_signature: response.razorpay_signature,
      });
      setPhase(result.status === 'paid' ? { kind: 'paid', result } : { kind: 'pending', result });
      void reload();
    } catch (err) {
      // 4xx = Elqyra checked and refused (bad signature, failed or mismatched payment); anything else may be transient.
      const definitive =
        err instanceof ApiError &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 429 &&
        err.code !== 'PAYMENT_UNCONFIRMED';
      setPhase(
        definitive
          ? { kind: 'error', message: apiErrorMessage(err), paymentId: response.razorpay_payment_id }
          : { kind: 'unconfirmed', response, message: apiErrorMessage(err) },
      );
    }
  }

  async function pay() {
    if (!data?.online || ['starting', 'checkout', 'verifying'].includes(phase.kind)) return;
    setPhase({ kind: 'starting' });
    lastFailure.current = null;
    try {
      await loadRazorpayCheckout();
      const order = await publicPayApi.createOrder(token);
      const Razorpay = window.Razorpay;
      if (!Razorpay) throw new Error("Couldn't start the secure payment window. Please try again.");
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: order.companyName,
        description: order.description,
        image: order.image ?? undefined,
        order_id: order.orderId,
        prefill: order.prefill,
        theme: order.themeColor ? { color: order.themeColor } : undefined,
        retry: { enabled: true },
        handler: (response) => void verify(response),
        modal: {
          confirm_close: true,
          ondismiss: () =>
            setPhase((p) => {
              if (p.kind !== 'checkout') return p;
              return lastFailure.current
                ? {
                    kind: 'error',
                    message: `${lastFailure.current} If any amount was debited, your bank usually reverses it automatically.`,
                  }
                : {
                    kind: 'idle',
                    notice:
                      "Payment window closed. If you completed a payment it will show here once it's confirmed — otherwise you can try again.",
                  };
            }),
        },
      });
      checkout.on('payment.failed', (r) => {
        lastFailure.current = r.error?.description || 'The payment failed.';
      });
      setPhase({ kind: 'checkout' });
      checkout.open();
    } catch (err) {
      setPhase({
        kind: 'error',
        message: apiErrorMessage(err, "Couldn't start the payment. Please try again."),
      });
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) void reload();
    }
  }

  if (q.isLoading || (!data && !q.isError)) {
    return (
      <Shell>
        <div
          className="space-y-4 rounded-xl border bg-card p-6 shadow-xs"
          aria-busy="true"
          aria-label="Loading invoice"
        >
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-24 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-lg" />
        </div>
      </Shell>
    );
  }

  if (q.isError || !data) {
    const err = q.error;
    const notFound = err instanceof ApiError && err.status === 404;
    const expired = err instanceof ApiError && err.code === 'PAY_LINK_EXPIRED';
    return (
      <Shell>
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card px-6 py-10 text-center shadow-xs">
          <div className="flex size-12 items-center justify-center rounded-xl border bg-subtle text-muted-foreground">
            <LinkIcon className="size-6" />
          </div>
          <h1 className="text-lg font-semibold">
            {expired
              ? 'This payment link has expired'
              : notFound
                ? 'This payment link isn’t valid'
                : 'We couldn’t load this invoice'}
          </h1>
          <p className="max-w-sm text-sm text-muted-foreground">
            {notFound
              ? 'It may have been revoked or replaced by a newer link. Ask the company that sent it for a new payment link.'
              : apiErrorMessage(err)}
          </p>
          {!notFound && (
            <Button variant="outline" onClick={() => q.refetch()}>
              <RefreshCw /> Try again
            </Button>
          )}
        </div>
      </Shell>
    );
  }

  const inv = data.invoice;
  const company = data.company;
  const brand = company.brandColor;
  const paidInFull = inv.status === 'PAID';
  const displayStatus =
    inv.isOverdue && (inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID') ? 'OVERDUE' : inv.status;
  const amountDue = formatCurrency(inv.balanceDue, inv.currency);
  const busy = phase.kind === 'starting' || phase.kind === 'checkout' || phase.kind === 'verifying';
  const mailto = company.email
    ? `mailto:${company.email}?subject=${encodeURIComponent(`Payment for invoice ${inv.number}`)}`
    : null;

  return (
    <Shell company={company}>
      <article className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs">
        <div
          aria-hidden
          className="h-1.5 bg-primary"
          style={brand ? { backgroundColor: brand } : undefined}
        />
        {phase.kind === 'paid' ? (
          <PaidReceipt result={phase.result} invoiceNumber={inv.number} companyName={company.name} />
        ) : (
          <div className="space-y-6 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Invoice</p>
                <h1 className="truncate font-semibold">{inv.number}</h1>
              </div>
              <StatusBadge status={displayStatus} />
            </div>

            <div>
              <p className="text-sm text-muted-foreground">{paidInFull ? 'Amount paid' : 'Amount due'}</p>
              <p className="mt-0.5 text-4xl font-semibold tracking-tight tabular-nums sm:text-[2.75rem]">
                {paidInFull ? formatCurrency(inv.total, inv.currency) : amountDue}
              </p>
              {!paidInFull && inv.status !== 'CANCELLED' && (
                <p
                  className={cn(
                    'mt-1 text-sm',
                    inv.isOverdue ? 'font-medium text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {inv.isOverdue ? `Was due ${formatDate(inv.dueDate)}` : `Due ${formatDate(inv.dueDate)}`}
                </p>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <Detail label="Billed to" value={data.client.name} />
              <Detail label="Issued" value={formatDate(inv.issueDate)} />
              <Detail label="Invoice total" value={formatCurrency(inv.total, inv.currency)} />
              {Number(inv.amountPaid) > 0 && (
                <Detail label="Paid so far" value={formatCurrency(inv.amountPaid, inv.currency)} />
              )}
            </dl>

            {inv.items.length > 0 && (
              <details className="group rounded-lg border bg-subtle px-3.5 py-2.5 text-sm">
                <summary className="cursor-pointer select-none font-medium marker:text-muted-foreground">
                  {pluralize(inv.itemCount, 'item')} on this invoice
                </summary>
                <ul className="mt-2 divide-y">
                  {inv.items.map((it, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <span className="block break-words">{it.description}</span>
                        <span className="text-xs text-muted-foreground">Qty {it.quantity}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">{formatCurrency(it.total, inv.currency)}</span>
                    </li>
                  ))}
                </ul>
                {inv.itemCount > inv.items.length && (
                  <p className="pt-1 text-xs text-muted-foreground">
                    + {pluralize(inv.itemCount - inv.items.length, 'more item')}
                  </p>
                )}
                <p className="flex justify-between border-t pt-2 text-xs text-muted-foreground">
                  <span>Taxes included</span>
                  <span className="tabular-nums">{formatCurrency(inv.taxTotal, inv.currency)}</span>
                </p>
              </details>
            )}

            <div className="space-y-3" aria-live="polite">
              {inv.status === 'CANCELLED' ? (
                <Alert variant="info" title="This invoice was cancelled">
                  Nothing is due. Contact {company.name} if you have questions.
                </Alert>
              ) : paidInFull ? (
                <Alert variant="success" title="Paid in full — thank you!">
                  {company.name} has received the full amount for this invoice.
                </Alert>
              ) : !data.payable ? null : (
                <>
                  {phase.kind === 'idle' && phase.notice && <Alert variant="info">{phase.notice}</Alert>}
                  {phase.kind === 'error' && (
                    <Alert variant="danger" title="Payment not completed">
                      <p>{phase.message}</p>
                      {phase.paymentId && (
                        <p className="mt-1">
                          If money was debited, contact {company.name} and quote payment ID{' '}
                          <code className="font-mono text-xs">{phase.paymentId}</code>.
                        </p>
                      )}
                    </Alert>
                  )}
                  {phase.kind === 'pending' && (
                    <Alert
                      variant="info"
                      title="Payment authorised"
                      action={
                        <Button size="sm" variant="outline" onClick={() => void reload()}>
                          <RefreshCw /> Check
                        </Button>
                      }
                    >
                      {phase.result.message}
                    </Alert>
                  )}
                  {phase.kind === 'unconfirmed' && (
                    <Alert variant="warning" title="We couldn't confirm your payment yet">
                      <p>{phase.message}</p>
                      <p className="mt-1">
                        Please don't pay again — if money was debited, {company.name} will see it
                        automatically.
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        className="mt-2"
                        onClick={() => void verify(phase.response)}
                      >
                        <RefreshCw /> Try confirming again
                      </Button>
                    </Alert>
                  )}

                  {data.online ? (
                    phase.kind === 'pending' || phase.kind === 'unconfirmed' ? null : (
                      <>
                        {data.online.mode === 'test' && (
                          <Alert variant="warning" title="Test mode">
                            This company is testing online payments — no real money will be charged.
                          </Alert>
                        )}
                        <Button
                          size="lg"
                          className="h-12 w-full text-base"
                          style={brand ? { backgroundColor: brand, color: textOn(brand) } : undefined}
                          loading={busy}
                          onClick={() => void pay()}
                        >
                          {!busy && <LockKeyhole />}
                          {phase.kind === 'starting'
                            ? 'Opening secure checkout…'
                            : phase.kind === 'checkout'
                              ? 'Complete the payment in the Razorpay window'
                              : phase.kind === 'verifying'
                                ? 'Confirming your payment…'
                                : `Pay ${amountDue} securely`}
                        </Button>
                        <p className="flex items-start gap-2 text-xs text-muted-foreground">
                          <ShieldCheck className="mt-px size-4 shrink-0 text-success" />
                          <span>
                            Pay by UPI, card, net banking or wallet on Razorpay's secure checkout. Your card
                            and UPI details go directly to Razorpay — {company.name} and Elqyra never see them.
                          </span>
                        </p>
                      </>
                    )
                  ) : (
                    <Alert
                      variant="info"
                      title={(data.onlineUnavailableReason ?? "Online payment isn't enabled").replace(
                        /\.$/,
                        '',
                      )}
                    >
                      To pay {amountDue}, contact {company.name}
                      {company.email ? (
                        <>
                          {' '}
                          at <a href={mailto!}>{company.email}</a>
                        </>
                      ) : null}
                      .
                    </Alert>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </article>

      {(company.email || company.phone) && (
        <p className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center text-xs text-muted-foreground">
          <span>Questions about this invoice?</span>
          {company.email && (
            <a className="inline-flex items-center gap-1 hover:text-foreground" href={mailto!}>
              <Mail className="size-3.5" /> {company.email}
            </a>
          )}
          {company.phone && (
            <a
              className="inline-flex items-center gap-1 hover:text-foreground"
              href={`tel:${company.phone.replace(/[^\d+]/g, '')}`}
            >
              <Phone className="size-3.5" /> {company.phone}
            </a>
          )}
        </p>
      )}
    </Shell>
  );
}

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function PaidReceipt({
  result,
  invoiceNumber,
  companyName,
}: {
  result: PublicPayVerifyResultDto;
  invoiceNumber: string;
  companyName: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center" role="status">
      <div className="flex size-14 items-center justify-center rounded-full bg-success/12 text-success">
        <CircleCheck className="size-8" />
      </div>
      <h1 className="text-xl font-semibold">Payment successful</h1>
      <p className="font-display text-3xl font-semibold tracking-tight tabular-nums">
        {formatCurrency(result.amount, result.currency)}
      </p>
      <p className="text-sm text-muted-foreground">
        Paid to {companyName} for invoice {invoiceNumber}.
      </p>
      <dl className="mt-2 w-full space-y-2 rounded-lg border bg-subtle p-4 text-left text-sm">
        {result.receiptNumber && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Receipt number</dt>
            <dd className="font-semibold">{result.receiptNumber}</dd>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Payment ID</dt>
          <dd className="truncate font-mono text-xs leading-5">{result.gatewayPaymentId}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        Keep these details for your records. You can safely close this page.
      </p>
    </div>
  );
}

function Shell({ company, children }: { company?: Company; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-subtle px-4 py-6 sm:py-12">
      <main className="mx-auto flex w-full max-w-md flex-col gap-4">
        {company && <CompanyHeader company={company} />}
        {children}
        <footer className="flex items-center justify-center gap-1.5 pt-2 text-xs text-muted-foreground">
          <ElqyraMark className="size-4" decorative /> Invoicing by Elqyra
          <Badge variant="outline" className="ml-1 font-normal">
            <LockKeyhole /> Secure link
          </Badge>
        </footer>
      </main>
    </div>
  );
}

function CompanyHeader({ company }: { company: Company }) {
  const [logoFailed, setLogoFailed] = useState(false);
  return (
    <header className="flex items-center gap-3">
      {company.logoUrl && !logoFailed ? (
        <img
          src={company.logoUrl}
          alt=""
          className="size-11 rounded-xl border bg-card object-contain p-1"
          referrerPolicy="no-referrer"
          onError={() => setLogoFailed(true)}
        />
      ) : (
        <span
          aria-hidden
          className="flex size-11 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground"
          style={
            company.brandColor
              ? { backgroundColor: company.brandColor, color: textOn(company.brandColor) }
              : undefined
          }
        >
          {initialsOf(company.name)}
        </span>
      )}
      <div className="min-w-0">
        <p className="truncate text-base font-semibold">{company.name}</p>
        <p className="text-xs text-muted-foreground">Invoice payment</p>
      </div>
    </header>
  );
}
