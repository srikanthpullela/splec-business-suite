import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { useWhereMetrics } from './api';
import { WhereMembers } from './WhereMembers';

export function WhereDashboardCard() {
  const query = useWhereMetrics();
  const { can, session } = useAuth();
  const result = query.data;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const age = result?.status === 'ok' ? now - Date.parse(result.metrics.generated_at) : 0;
  const stale = result?.status === 'ok' && (result.stale || age > 5 * 60_000 || age < -60_000);
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>WHERE usage</CardTitle>
        <CardDescription>Current snapshot, independent of the dashboard date filter. Not login or online activity.</CardDescription>
      </CardHeader>
      <CardContent>
        {query.isLoading ? <p className="text-sm">Loading WHERE metrics…</p> : query.error ? (
          <div className="space-y-2 text-sm">
            <p>WHERE metrics are unavailable. Previously loaded values are not shown.</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        ) : result?.status === 'unconfigured' ? (
          <p className="text-sm text-muted-foreground">WHERE is not connected. {can('integrations.manage') ? <Link className="text-primary underline" to="/integrations/where">Set up WHERE</Link> : 'Ask a company admin to connect it.'}</p>
        ) : result?.status === 'ok' ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{stale ? 'Stale snapshot · ' : 'Snapshot · '}{formatDateTime(result.metrics.generated_at)}</p>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {([
                ['Profiles', result.metrics.profiles],
                ['Active trips', result.metrics.active_trips],
                ['Approved trip memberships', result.metrics.active_trip_memberships],
                ['Distinct trip members', result.metrics.active_trip_members],
              ] as const).map(([label, count]) => <div key={label}><div className="text-xl font-semibold tabular-nums">{count.toLocaleString()}</div><div className="text-sm text-muted-foreground">{label}</div></div>)}
            </div>
            <p className="text-xs text-muted-foreground">Memberships are approved trip/person pairs on active, unexpired trips; members are distinct people. Deleted accounts and accounts without profiles are excluded from profiles.</p>
          </div>
        ) : null}
        {session?.membership?.isOwner && <WhereMembers key={session.tenant?.id} />}
      </CardContent>
    </Card>
  );
}
