import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, Blocks, Unplug } from 'lucide-react';
import { INTEGRATION_PROVIDER_BY_KEY, type IntegrationConnectionDto } from '@splec/shared';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { useDisconnectIntegration, useIntegrationConnections } from './api';
import { ProviderTile } from './ProviderTile';

export default function ConnectedAppsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const q = useIntegrationConnections();
  const disconnect = useDisconnectIntegration();
  const [pending, setPending] = useState<IntegrationConnectionDto | null>(null);
  const canManage = can('integrations.manage');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Connected Applications"
        description="Everything this company has connected, with sync status and errors."
        actions={
          <Button variant="outline" onClick={() => navigate('/integrations')}>
            <Blocks /> Browse marketplace
          </Button>
        }
      />
      <DataTable
        label="Connected applications"
        data={q.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        getRowId={(c) => c.id}
        emptyState={
          <EmptyState
            icon={Blocks}
            title="No apps connected yet"
            description="Connect outgoing webhooks to send Elqyra events to your own systems. More connectors are on the way."
            action={
              <Button asChild>
                <Link to="/integrations">
                  Open marketplace <ArrowRight />
                </Link>
              </Button>
            }
          />
        }
        columns={[
          {
            id: 'provider',
            header: 'Application',
            cell: (c) => (
              <div className="flex items-center gap-3">
                <ProviderTile name={c.providerName} color={INTEGRATION_PROVIDER_BY_KEY[c.provider]?.color ?? '#64748b'} size="sm" />
                <div className="min-w-0">
                  <div className="font-medium">{c.providerName}</div>
                  {(c.displayName || c.summary) && (
                    <div className="truncate text-xs text-muted-foreground">{[c.displayName, c.summary].filter(Boolean).join(' · ')}</div>
                  )}
                </div>
              </div>
            ),
          },
          {
            id: 'status',
            header: 'Status',
            cell: (c) => <StatusBadge status={c.status} label={c.status === 'DISCONNECTED' && c.synthetic ? 'Paused' : undefined} />,
          },
          {
            id: 'lastSync',
            header: 'Last activity',
            hideOnMobile: true,
            cell: (c) => (c.lastSyncAt ? <span title={formatDateTime(c.lastSyncAt)}>{formatRelative(c.lastSyncAt)}</span> : <span className="text-muted-foreground">Never</span>),
          },
          {
            id: 'lastError',
            header: 'Last error',
            hideOnMobile: true,
            cell: (c) => (c.lastError ? <span className="line-clamp-2 max-w-xs text-sm text-destructive">{c.lastError}</span> : <span className="text-muted-foreground">—</span>),
          },
          {
            id: 'connected',
            header: 'Connected',
            hideOnMobile: true,
            cell: (c) => (
              <div className="text-sm">
                <div>{c.connectedBy?.name ?? <span className="text-muted-foreground">—</span>}</div>
                <div className="text-xs text-muted-foreground">{formatDateTime(c.connectedAt)}</div>
              </div>
            ),
          },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (c) =>
              c.synthetic && c.manageUrl ? (
                <Button size="sm" variant="outline" onClick={() => navigate(c.manageUrl!)}>
                  Manage
                </Button>
              ) : canManage ? (
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setPending(c)}>
                  <Unplug /> Disconnect
                </Button>
              ) : null,
          },
        ]}
      />
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        destructive
        title={`Disconnect ${pending?.providerName ?? ''}?`}
        description="Elqyra will revoke access where the provider supports it and permanently delete the stored credentials. Data already synced stays in Elqyra."
        confirmLabel="Disconnect"
        onConfirm={() =>
          disconnect
            .mutateAsync(pending!.id)
            .then(() => toast.success(`${pending!.providerName} disconnected`))
            .catch((e) => {
              toast.error("Couldn't disconnect", { description: apiErrorMessage(e) });
              throw e;
            })
        }
      />
    </div>
  );
}
