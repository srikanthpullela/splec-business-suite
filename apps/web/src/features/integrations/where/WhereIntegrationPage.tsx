import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { api, apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useWhereDisconnect, useWhereStatus } from './api';

export default function WhereIntegrationPage() {
  const { can, session } = useAuth();
  const status = useWhereStatus();
  const disconnect = useWhereDisconnect();
  const connection = status.data?.connection;

  return (
    <div className="space-y-6">
      <PageHeader title="WHERE" description="Connect aggregate profiles and active-trip participation to this company's dashboard." />
      {status.isLoading ? <p>Loading connection…</p> : status.error ? <ErrorState error={status.error} onRetry={() => void status.refetch()} /> : (
        <Card>
          <CardHeader><CardTitle>{connection ? 'WHERE connected' : 'Connect WHERE'}</CardTitle><CardDescription>The dedicated metrics secret is encrypted and never returned. This does not track logins or retain history.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {!can('integrations.manage') ? <Alert variant="info" title="Integration management required">Ask a company admin to configure this connection.</Alert> : (
              <>
                <p className="text-sm">An owner can connect or replace WHERE securely from a trusted terminal using <code>node scripts/where-provision.mjs</code>. Do not enter the secret in a browser.</p>
                {connection && <Button variant="outline" loading={disconnect.isPending} onClick={async () => {
                  try { await disconnect.mutateAsync(connection.id); toast.success('WHERE disconnected'); }
                  catch (error) { toast.error("Couldn't disconnect WHERE", { description: apiErrorMessage(error) }); }
                }}>Disconnect WHERE</Button>}
              </>
            )}
          </CardContent>
        </Card>
      )}
      {connection && session?.membership?.isOwner && can('integrations.manage') && <MemberConfiguration key={session.tenant?.id} />}
    </div>
  );
}

function MemberConfiguration() {
  const [status, setStatus] = useState<'loading' | 'configured' | 'unconfigured' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    api.get<{ configured: boolean }>('/integrations/where/members/status', { signal: controller.signal, cache: 'no-store' })
      .then((result) => { if (!controller.signal.aborted) setStatus(result.configured ? 'configured' : 'unconfigured'); })
      .catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => controller.abort();
  }, [attempt]);
  return <Card>
    <CardHeader><CardTitle>Owner-only WHERE members</CardTitle><CardDescription>Member details are available only to company owners. A separate members secret must be provisioned securely through the backend, not entered in the browser.</CardDescription></CardHeader>
    <CardContent className="space-y-2">
      <p className="text-sm">{status === 'loading' ? 'Checking member access…' : status === 'configured' ? 'Member access is configured.' : status === 'unconfigured' ? 'Member access is not configured.' : 'Member access status is unavailable.'}</p>
      {status !== 'loading' && <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>Refresh status</Button>}
    </CardContent>
  </Card>;
}
