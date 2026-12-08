import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  ArrowLeft,
  ExternalLink,
  Eye,
  EyeOff,
  IndianRupee,
  KeyRound,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unplug,
  Webhook,
} from 'lucide-react';
import {
  INTEGRATION_PROVIDER_BY_KEY,
  RAZORPAY_DOCS,
  razorpayConnectSchema,
  razorpayModeFromKeyId,
  type PaymentOrderDto,
  type PaymentOrderStatus,
  type RazorpayConnectResultDto,
  type RazorpayStatusDto,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatDateTime, formatRelative } from '@/lib/utils';
import { ProviderTile } from '../ProviderTile';
import { CopyButton } from './CopyButton';
import {
  useConnectRazorpay,
  useDisconnectRazorpay,
  useRazorpayOrders,
  useRazorpayStatus,
  useRefreshPaymentOrder,
} from './api';

type ConnectIn = z.input<typeof razorpayConnectSchema>;
type ConnectOut = z.output<typeof razorpayConnectSchema>;

const PROVIDER = INTEGRATION_PROVIDER_BY_KEY.razorpay!;

const ORDER_STATUS: Record<PaymentOrderStatus, { badge: string; label: string }> = {
  CREATED: { badge: 'PENDING', label: 'Awaiting payment' },
  PAID: { badge: 'PAID', label: 'Paid' },
  FAILED: { badge: 'FAILED', label: 'Failed' },
  EXPIRED: { badge: 'EXPIRED', label: 'Expired' },
};

function randomSecret() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Razorpay setup (/integrations/razorpay): connect keys, webhook instructions, recent orders and reconciliation. */
export default function RazorpayIntegrationPage() {
  const { can } = useAuth();
  const manage = can('integrations.manage');
  const status = useRazorpayStatus();
  const disconnect = useDisconnectRazorpay();
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const s = status.data;
  const connection = s?.connected ? s.connection : null;

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
          <Link to="/integrations?category=payments">
            <ArrowLeft /> Integration Marketplace
          </Link>
        </Button>
      </div>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-3">
            <ProviderTile name={PROVIDER.name} color={PROVIDER.color} size="sm" /> Razorpay
          </span>
        }
        meta={
          <>
            <Badge variant="info">Beta</Badge>
            {connection && <ModeBadge mode={connection.mode} />}
          </>
        }
        description="Let clients pay your invoices online by UPI, cards, net banking and wallets — straight into your own Razorpay account. Payments are confirmed with Razorpay and recorded against the invoice automatically."
        actions={
          connection && manage ? (
            <>
              <Button variant="outline" onClick={() => setReplaceOpen(true)}>
                <KeyRound /> Replace keys
              </Button>
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                onClick={() => setConfirmDisconnect(true)}
              >
                <Unplug /> Disconnect
              </Button>
            </>
          ) : null
        }
      />

      {status.isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
        </div>
      ) : status.error || !s ? (
        <ErrorState error={status.error} onRetry={() => status.refetch()} />
      ) : connection ? (
        <ConnectedView status={s} connection={connection} />
      ) : (
        <SetupView manage={manage} />
      )}

      <Dialog open={replaceOpen} onOpenChange={setReplaceOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Replace Razorpay keys</DialogTitle>
            <DialogDescription>
              The webhook URL stays the same. If you change the webhook secret, update it in Razorpay too.
            </DialogDescription>
          </DialogHeader>
          <ConnectForm submitLabel="Validate & save keys" onConnected={() => setReplaceOpen(false)} />
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        destructive
        title="Disconnect Razorpay?"
        confirmLabel="Disconnect"
        description="Elqyra deletes the stored API keys and webhook secret. Payment links keep working but ask clients to contact you instead of paying online, and payments made after this won't be recorded automatically. Also remove the webhook in your Razorpay dashboard."
        onConfirm={() =>
          disconnect
            .mutateAsync(connection!.id)
            .then(() => toast.success('Razorpay disconnected', { description: 'Stored keys were deleted.' }))
            .catch((e) => {
              toast.error("Couldn't disconnect Razorpay", { description: apiErrorMessage(e) });
              throw e;
            })
        }
      />
    </div>
  );
}

function ModeBadge({ mode }: { mode: 'test' | 'live' }) {
  return mode === 'live' ? (
    <Badge variant="success" dot>
      Live mode
    </Badge>
  ) : (
    <Badge variant="warning" dot>
      Test mode
    </Badge>
  );
}

function SetupView({ manage }: { manage: boolean }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" /> How it works
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
              <li>
                Paste your Razorpay API key pair and choose a webhook secret. Elqyra checks the keys with
                Razorpay before saving.
              </li>
              <li>
                Share an invoice's <span className="font-medium text-foreground">Payment link</span>. Your
                client sees the invoice and pays the balance due on Razorpay's hosted checkout.
              </li>
              <li>
                Elqyra verifies every payment with Razorpay (signature + API check, plus signed webhooks) and
                records it against the invoice with a receipt number — exactly once, even if notifications
                arrive twice.
              </li>
            </ol>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-success" /> Security
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
              <li>
                Keys and the webhook secret are encrypted (AES-256-GCM) and never shown again after saving.
              </li>
              <li>Card and UPI details are entered on Razorpay's checkout — they never touch Elqyra.</li>
              <li>
                Webhooks are accepted only with a valid Razorpay signature; every connection change and
                recorded payment is audited.
              </li>
            </ul>
          </CardContent>
        </Card>
        <Alert variant="info" title="Beta">
          Online payments are new in Elqyra. Start with <strong>Test mode</strong> keys (rzp_test_…) and make a
          test payment before switching to live keys.
        </Alert>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Connect your Razorpay account</CardTitle>
          <CardDescription>
            In the Razorpay Dashboard open{' '}
            <span className="font-medium text-foreground">Account &amp; Settings → API keys</span> and
            generate a key pair.{' '}
            <a
              className="font-medium text-primary hover:underline"
              href={RAZORPAY_DOCS.apiKeys}
              target="_blank"
              rel="noreferrer"
            >
              Razorpay guide <ExternalLink className="inline size-3" />
            </a>
          </CardDescription>
        </CardHeader>
        <CardContent>
          {manage ? (
            <ConnectForm submitLabel="Connect Razorpay" />
          ) : (
            <Alert variant="info">
              Only people who can manage integrations can connect Razorpay. Ask a company admin to set it up.
            </Alert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ConnectForm({
  submitLabel,
  onConnected,
}: {
  submitLabel: string;
  onConnected?: (r: RazorpayConnectResultDto) => void;
}) {
  const connect = useConnectRazorpay();
  const [formError, setFormError] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ConnectIn, unknown, ConnectOut>({
    resolver: zodResolver(razorpayConnectSchema),
    defaultValues: { keyId: '', keySecret: '', webhookSecret: '' },
  });
  const mode = razorpayModeFromKeyId(watch('keyId'));

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await connect.mutateAsync(values);
      toast.success(`Razorpay connected in ${res.mode} mode`, {
        description: 'Now add the webhook in your Razorpay dashboard.',
      });
      onConnected?.(res);
    } catch (e) {
      if (!applyApiErrors(e, setError)) setFormError(apiErrorMessage(e));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {formError && <Alert variant="danger">{formError}</Alert>}
      <FormField
        label="Key ID"
        required
        error={errors.keyId?.message}
        description={
          mode === 'live'
            ? 'Live key — clients will be charged real money.'
            : mode === 'test'
              ? 'Test key — no real money moves. Great for trying it out.'
              : 'Starts with rzp_test_ (test mode) or rzp_live_ (live mode).'
        }
      >
        <Input
          {...register('keyId')}
          placeholder="rzp_test_…"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
        />
      </FormField>
      <FormField
        label="Key secret"
        required
        error={errors.keySecret?.message}
        description="Shown once by Razorpay when you generate the key."
      >
        <Input {...register('keySecret')} type="password" autoComplete="new-password" spellCheck={false} />
      </FormField>
      <FormField
        label="Webhook secret"
        required
        error={errors.webhookSecret?.message}
        description="Any long random string. Enter the same secret when you add the webhook in Razorpay."
        labelAside={
          <button
            type="button"
            className="text-xs font-medium text-primary hover:underline"
            onClick={() => {
              setValue('webhookSecret', randomSecret(), { shouldValidate: true, shouldDirty: true });
              setShowSecret(true);
            }}
          >
            Generate
          </button>
        }
      >
        <Input
          {...register('webhookSecret')}
          type={showSecret ? 'text' : 'password'}
          autoComplete="new-password"
          spellCheck={false}
          trailing={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={showSecret ? 'Hide webhook secret' : 'Show webhook secret'}
              onClick={() => setShowSecret((v) => !v)}
            >
              {showSecret ? <EyeOff /> : <Eye />}
            </Button>
          }
        />
      </FormField>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <a
          className="text-xs font-medium text-primary hover:underline"
          href={RAZORPAY_DOCS.webhooks}
          target="_blank"
          rel="noreferrer"
        >
          About Razorpay webhooks <ExternalLink className="inline size-3" />
        </a>
        <Button type="submit" loading={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function ConnectedView({
  status,
  connection,
}: {
  status: RazorpayStatusDto;
  connection: NonNullable<RazorpayStatusDto['connection']>;
}) {
  const { can } = useAuth();
  const last = status.lastWebhook;
  return (
    <div className="space-y-6">
      {connection.status === 'ERROR' && (
        <Alert variant="danger" title="Razorpay needs attention">
          {connection.lastError ?? 'Razorpay rejected the stored keys.'} Online payment is paused until you
          replace the keys.
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Connection</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-3 text-sm">
              <Row label="Status">
                <StatusBadge status={connection.status} />
              </Row>
              <Row label="Mode">
                <ModeBadge mode={connection.mode} />
              </Row>
              <Row label="Key ID">
                <code className="font-mono text-xs">{connection.keyIdMasked}</code>
              </Row>
              <Row label="Connected">
                <span title={formatDateTime(connection.connectedAt)}>
                  {formatRelative(connection.connectedAt)}
                  {connection.connectedBy ? ` by ${connection.connectedBy.name}` : ''}
                </span>
              </Row>
              <Row label="Last webhook">
                {last ? (
                  <span title={formatDateTime(last.receivedAt)}>
                    {formatRelative(last.receivedAt)} ·{' '}
                    <code className="text-xs">{last.eventType ?? 'unknown'}</code>
                  </span>
                ) : (
                  <span className="text-muted-foreground">None yet</span>
                )}
              </Row>
            </dl>
            {connection.mode === 'test' && (
              <Alert variant="warning" className="mt-4">
                Test mode: clients can try the checkout with Razorpay test cards/UPI, but no real money moves.
                Replace the keys with live keys when you're ready.
              </Alert>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Webhook className="size-4" /> Webhook setup
            </CardTitle>
            <CardDescription>
              So payments are recorded even if the client closes the page, add this webhook in Razorpay.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border bg-subtle px-3 py-2 font-mono text-xs whitespace-nowrap select-all">
                {connection.webhookUrl}
              </code>
              <CopyButton value={connection.webhookUrl} size="sm" />
            </div>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
              <li>
                In the Razorpay Dashboard ({connection.mode === 'live' ? 'Live' : 'Test'} mode), open{' '}
                <span className="font-medium text-foreground">Account &amp; Settings → Webhooks</span> and
                choose <span className="font-medium text-foreground">Add new webhook</span>.
              </li>
              <li>Paste the URL above and enter the same webhook secret you saved in Elqyra.</li>
              <li>
                Select the events{' '}
                {status.webhookEvents.map((e, i) => (
                  <span key={e}>
                    <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">{e}</code>
                    {i < status.webhookEvents.length - 1 ? ', ' : ''}
                  </span>
                ))}{' '}
                and save.
              </li>
            </ol>
            {!last ? (
              <Alert variant="info">
                No webhooks received yet. Make a test payment from an invoice's payment link to confirm the
                setup.
              </Alert>
            ) : !last.signatureValid ? (
              <Alert variant="warning" title="The last webhook was rejected">
                {last.error ?? 'Its signature did not match.'} Check that the webhook secret in Razorpay
                matches the one saved in Elqyra (use “Replace keys” to change it).
              </Alert>
            ) : (
              <Alert variant="success">
                Webhooks are arriving — last one {formatRelative(last.receivedAt)} (
                {last.status.toLowerCase()}).
              </Alert>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Awaiting payment"
          value={status.stats.ordersAwaitingPayment}
          icon={ReceiptText}
          hint="Checkout orders not paid yet"
        />
        <StatCard
          label="Paid online"
          value={status.stats.paymentsRecorded}
          icon={ShieldCheck}
          hint={`${status.stats.ordersFailed} failed attempt${status.stats.ordersFailed === 1 ? '' : 's'}`}
        />
        <StatCard
          label="Collected online"
          value={formatCurrency(status.stats.amountCollected, status.currency)}
          icon={IndianRupee}
        />
        <StatCard
          label="Webhooks"
          value={status.stats.webhooksReceived}
          icon={Webhook}
          hint={
            status.stats.webhooksRejected
              ? `${status.stats.webhooksRejected} rejected (bad signature)`
              : 'All signatures valid'
          }
        />
      </div>

      {can('payments.view') && <OrdersCard />}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

function OrdersCard() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const orders = useRazorpayOrders(page, pageSize);
  const refresh = useRefreshPaymentOrder();
  const [refreshing, setRefreshing] = useState<string | null>(null);

  const onRefresh = (o: PaymentOrderDto) => {
    setRefreshing(o.id);
    refresh
      .mutateAsync(o.id)
      .then((r) =>
        r.recorded > 0
          ? toast.success('Missed payment recorded', { description: r.message })
          : toast.info(`Order ${o.gatewayOrderId}`, { description: r.message }),
      )
      .catch((e) =>
        toast.error("Couldn't check the order with Razorpay", { description: apiErrorMessage(e) }),
      )
      .finally(() => setRefreshing(null));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent checkout orders</CardTitle>
        <CardDescription>
          Every online payment attempt creates a Razorpay order. If a webhook was missed, use Refresh to check
          the order with Razorpay and record the payment.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable
          label="Razorpay orders"
          data={orders.data}
          loading={orders.isLoading || orders.isFetching}
          error={orders.error}
          onRetry={() => orders.refetch()}
          getRowId={(o) => o.id}
          onPageChange={setPage}
          onPageSizeChange={(n) => {
            setPageSize(n);
            setPage(1);
          }}
          pageSizeOptions={[10, 20, 50]}
          emptyState={
            <EmptyState
              icon={ReceiptText}
              compact
              title="No online payments yet"
              description="Orders appear here when a client starts paying from a payment link."
            />
          }
          columns={[
            {
              id: 'createdAt',
              header: 'Created',
              cell: (o) => (
                <span className="whitespace-nowrap" title={formatDateTime(o.createdAt)}>
                  {formatRelative(o.createdAt)}
                </span>
              ),
            },
            {
              id: 'invoice',
              header: 'Invoice',
              cell: (o) => (
                <div className="min-w-0">
                  <Link to={`/finance/invoices/${o.invoiceId}`} className="font-medium hover:underline">
                    {o.invoiceNumber}
                  </Link>
                  {o.clientName && (
                    <div className="truncate text-xs text-muted-foreground">{o.clientName}</div>
                  )}
                </div>
              ),
            },
            {
              id: 'order',
              header: 'Razorpay order',
              hideOnMobile: true,
              cell: (o) => <code className="font-mono text-xs">{o.gatewayOrderId}</code>,
            },
            {
              id: 'amount',
              header: 'Amount',
              align: 'right',
              cell: (o) => <span className="tabular-nums">{formatCurrency(o.amount, o.currency)}</span>,
            },
            {
              id: 'status',
              header: 'Status',
              cell: (o) => (
                <StatusBadge
                  status={ORDER_STATUS[o.status]?.badge ?? o.status}
                  label={ORDER_STATUS[o.status]?.label}
                />
              ),
            },
            {
              id: 'receipt',
              header: 'Receipt',
              hideOnMobile: true,
              cell: (o) =>
                o.payment?.receiptNumber ? (
                  <span className="font-medium">{o.payment.receiptNumber}</span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                ),
            },
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right',
              cell: (o) =>
                can('payments.record') ? (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={refreshing === o.id}
                    disabled={!!refreshing && refreshing !== o.id}
                    onClick={() => onRefresh(o)}
                  >
                    {refreshing !== o.id && <RefreshCw />} Refresh
                  </Button>
                ) : null,
            },
          ]}
        />
      </CardContent>
    </Card>
  );
}
