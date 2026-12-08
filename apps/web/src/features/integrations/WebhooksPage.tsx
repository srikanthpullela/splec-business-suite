import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Ellipsis, History, Pencil, Plus, RotateCw, Send, Trash2, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import type { WebhookEndpointDto, WebhookEndpointWithSecretDto } from '@splec/shared';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { useDeleteWebhook, useRotateWebhookSecret, useTestWebhook, useUpdateWebhook, useWebhookDeliveries, useWebhooks } from './api';
import { SecretRevealDialog, WebhookFormDialog, eventLabel } from './webhook-dialogs';

function EventsCell({ events }: { events: string[] }) {
  if (events.includes('*')) return <Badge variant="primary">All events</Badge>;
  return (
    <Tooltip content={<span className="whitespace-pre-line">{events.join('\n')}</span>}>
      <span className="flex flex-wrap gap-1">
        {events.slice(0, 2).map((e) => (
          <Badge key={e} variant="outline" className="font-mono text-[11px] font-normal">
            {e}
          </Badge>
        ))}
        {events.length > 2 && <Badge variant="neutral">+{events.length - 2}</Badge>}
      </span>
    </Tooltip>
  );
}

function DeliveriesSheet({ endpoint, onClose }: { endpoint: WebhookEndpointDto | null; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const q = useWebhookDeliveries(endpoint?.id ?? null, page, pageSize);
  return (
    <Sheet open={!!endpoint} onOpenChange={(o) => !o && onClose()}>
      <SheetContent size="xl">
        <SheetHeader>
          <SheetTitle>Delivery log</SheetTitle>
          <SheetDescription className="truncate">{endpoint?.url}</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <DataTable
            label="Webhook deliveries"
            data={q.data}
            loading={q.isLoading || q.isFetching}
            error={q.error}
            onRetry={() => q.refetch()}
            getRowId={(d) => d.id}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
            emptyState={<EmptyState icon={History} compact title="No deliveries yet" description="Use “Send test” or wait for a subscribed event." />}
            columns={[
              {
                id: 'event',
                header: 'Event',
                cell: (d) => (
                  <div>
                    <div className="font-medium">{d.eventType === 'webhook.ping' ? 'Test ping' : eventLabel(d.eventType)}</div>
                    <code className="text-[11px] text-muted-foreground">{d.eventType}</code>
                  </div>
                ),
              },
              { id: 'status', header: 'Status', cell: (d) => <StatusBadge status={d.status} /> },
              { id: 'code', header: 'Response', align: 'right', cell: (d) => (d.responseCode ? <span className="tabular-nums">{d.responseCode}</span> : '—') },
              { id: 'duration', header: 'Duration', align: 'right', hideOnMobile: true, cell: (d) => (d.durationMs !== null ? `${d.durationMs} ms` : '—') },
              { id: 'attempts', header: 'Attempts', align: 'right', hideOnMobile: true, cell: (d) => <span className="tabular-nums">{d.attempts}</span> },
              {
                id: 'error',
                header: 'Error',
                hideOnMobile: true,
                cell: (d) => (d.error ? <span className="line-clamp-2 max-w-56 text-xs text-destructive">{d.error}</span> : <span className="text-muted-foreground">—</span>),
              },
              { id: 'time', header: 'Time', cell: (d) => <span title={formatDateTime(d.updatedAt)}>{formatRelative(d.updatedAt)}</span> },
            ]}
          />
          <p className="mt-3 text-xs text-muted-foreground">
            Failed event deliveries are retried automatically with exponential backoff (up to 8 attempts). Successful deliveries are never re-sent.
          </p>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

export default function WebhooksPage() {
  const [sp, setSp] = useSearchParams();
  const q = useWebhooks();
  const update = useUpdateWebhook();
  const remove = useDeleteWebhook();
  const rotate = useRotateWebhookSecret();
  const test = useTestWebhook();
  const [formOpen, setFormOpen] = useState(sp.get('new') === '1');
  const [editing, setEditing] = useState<WebhookEndpointDto | null>(null);
  const [secret, setSecret] = useState<WebhookEndpointWithSecretDto | null>(null);
  const [deleting, setDeleting] = useState<WebhookEndpointDto | null>(null);
  const [rotating, setRotating] = useState<WebhookEndpointDto | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const deliveriesId = sp.get('deliveries');
  const deliveriesFor = q.data?.find((e) => e.id === deliveriesId) ?? null;
  const setDeliveries = (id: string | null) =>
    setSp((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set('deliveries', id);
      else next.delete('deliveries');
      return next;
    });

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const sendTest = async (e: WebhookEndpointDto) => {
    setTestingId(e.id);
    try {
      const r = await test.mutateAsync(e.id);
      if (r.status === 'SUCCEEDED') toast.success('Test delivered', { description: `HTTP ${r.responseCode} in ${r.durationMs} ms` });
      else toast.error('Test delivery failed', { description: `${r.error ?? 'Unknown error'}${r.durationMs ? ` · ${r.durationMs} ms` : ''}` });
    } catch (err) {
      toast.error("Couldn't send test", { description: apiErrorMessage(err) });
    } finally {
      setTestingId(null);
    }
  };

  const toggleActive = (e: WebhookEndpointDto, isActive: boolean) =>
    update
      .mutateAsync({ id: e.id, isActive })
      .then(() => toast.success(isActive ? 'Endpoint enabled' : 'Endpoint paused'))
      .catch((err) => toast.error("Couldn't update endpoint", { description: apiErrorMessage(err) }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webhooks"
        description="Send signed, real-time Elqyra events to your own systems. Deliveries are retried and logged."
        actions={
          <Button onClick={openCreate}>
            <Plus /> Add endpoint
          </Button>
        }
      />
      <DataTable
        label="Webhook endpoints"
        data={q.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        getRowId={(e) => e.id}
        emptyState={
          <EmptyState
            icon={Webhook}
            title="No webhook endpoints yet"
            description="Add an HTTPS endpoint and choose which events to receive — for example new leads, issued invoices or completed tasks."
            action={
              <Button onClick={openCreate}>
                <Plus /> Add endpoint
              </Button>
            }
          />
        }
        columns={[
          {
            id: 'url',
            header: 'Endpoint',
            cell: (e) => (
              <div className="min-w-0 max-w-sm">
                <div className="truncate font-mono text-sm" title={e.url}>
                  {e.url}
                </div>
                {e.description && <div className="truncate text-xs text-muted-foreground">{e.description}</div>}
              </div>
            ),
          },
          { id: 'events', header: 'Events', hideOnMobile: true, cell: (e) => <EventsCell events={e.events} /> },
          {
            id: 'active',
            header: 'Active',
            cell: (e) => <Switch checked={e.isActive} onCheckedChange={(c) => toggleActive(e, c)} aria-label={e.isActive ? 'Pause endpoint' : 'Enable endpoint'} />,
          },
          {
            id: 'last',
            header: 'Last delivery',
            hideOnMobile: true,
            cell: (e) =>
              e.lastDelivery ? (
                <button type="button" className="flex flex-col items-start gap-0.5 text-left" onClick={() => setDeliveries(e.id)}>
                  <StatusBadge status={e.lastDelivery.status} label={e.lastDelivery.responseCode ? `${e.lastDelivery.status === 'SUCCEEDED' ? 'Succeeded' : e.lastDelivery.status === 'FAILED' ? 'Failed' : 'Pending'} · ${e.lastDelivery.responseCode}` : undefined} />
                  <span className="text-xs text-muted-foreground">{formatRelative(e.lastDelivery.at)}</span>
                </button>
              ) : (
                <span className="text-sm text-muted-foreground">No deliveries yet</span>
              ),
          },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (e) => (
              <div className="flex items-center justify-end gap-1">
                <Button size="sm" variant="outline" loading={testingId === e.id} onClick={() => sendTest(e)}>
                  <Send /> Send test
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label="More actions">
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        setEditing(e);
                        setFormOpen(true);
                      }}
                    >
                      <Pencil /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setDeliveries(e.id)}>
                      <History /> Delivery log
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setRotating(e)}>
                      <RotateCw /> Rotate secret
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => setDeleting(e)}>
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ),
          },
        ]}
      />

      <WebhookFormDialog
        open={formOpen}
        onOpenChange={(o) => {
          setFormOpen(o);
          if (!o && sp.get('new')) setSp((p) => (p.delete('new'), p), { replace: true });
        }}
        endpoint={editing}
        onCreated={(created) => {
          toast.success('Webhook endpoint added');
          setSecret(created);
        }}
      />
      <SecretRevealDialog endpoint={secret} onClose={() => setSecret(null)} />
      <DeliveriesSheet key={deliveriesFor?.id ?? 'none'} endpoint={deliveriesFor} onClose={() => setDeliveries(null)} />
      <ConfirmDialog
        open={!!rotating}
        onOpenChange={(o) => !o && setRotating(null)}
        title="Rotate signing secret?"
        description="A new secret is generated and the old one stops working immediately. Update your receiver before the next event arrives."
        confirmLabel="Rotate secret"
        onConfirm={() =>
          rotate
            .mutateAsync(rotating!.id)
            .then((r) => setSecret(r))
            .catch((err) => {
              toast.error("Couldn't rotate secret", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        destructive
        title="Delete webhook endpoint?"
        description={`${deleting?.url ?? ''} will stop receiving events and its delivery log will be deleted.`}
        confirmLabel="Delete"
        onConfirm={() =>
          remove
            .mutateAsync(deleting!.id)
            .then(() => toast.success('Webhook endpoint deleted'))
            .catch((err) => {
              toast.error("Couldn't delete endpoint", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
    </div>
  );
}
