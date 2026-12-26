import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { api, apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useWhereConnect, useWhereDisconnect, useWhereStatus } from './api';

export default function WhereIntegrationPage() {
  const { can, session } = useAuth();
  const status = useWhereStatus();
  const connect = useWhereConnect();
  const disconnect = useWhereDisconnect();
  const [projectRef, setProjectRef] = useState('');
  const [secret, setSecret] = useState('');
  const connection = status.data?.connection;

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await connect.mutateAsync({ projectRef: projectRef.trim(), secret: secret.trim() });
      setSecret('');
      setProjectRef('');
      toast.success('WHERE connected');
    } catch (error) {
      toast.error("Couldn't connect WHERE", { description: apiErrorMessage(error) });
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="WHERE" description="Connect aggregate profiles and active-trip participation to this company's dashboard." />
      {status.isLoading ? <p>Loading connection…</p> : status.error ? <ErrorState error={status.error} onRetry={() => void status.refetch()} /> : (
        <Card>
          <CardHeader><CardTitle>{connection ? 'WHERE connected' : 'Connect WHERE'}</CardTitle><CardDescription>The dedicated metrics secret is encrypted and never returned. This does not track logins or retain history.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {!can('integrations.manage') ? <Alert variant="info" title="Integration management required">Ask a company admin to configure this connection.</Alert> : (
              <>
                <form className="space-y-4" onSubmit={(event) => void submit(event)}>
                  <FormField label="Supabase project reference" required description="The 20-character project reference, not a URL."><Input required pattern="[a-z0-9]{20}" value={projectRef} onChange={(e) => setProjectRef(e.target.value)} autoComplete="off" /></FormField>
                  <FormField label="WHERE metrics secret" required description="The dedicated 64-character lowercase hexadecimal secret configured on the WHERE function."><Input required type="password" pattern="[a-f0-9]{64}" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" spellCheck={false} /></FormField>
                  <Button type="submit" loading={connect.isPending}>{connection ? 'Replace connection' : 'Connect WHERE'}</Button>
                </form>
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
