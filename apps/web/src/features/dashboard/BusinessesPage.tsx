import { ArrowRight, Building } from 'lucide-react';
import { Link } from 'react-router';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { useSession } from '@/lib/auth';
import { useOpenBusiness } from './useOpenBusiness';

export default function BusinessesPage() {
  const session = useSession();
  const { open, opening } = useOpenBusiness();
  const memberships = session.memberships.filter((m) => m.status === 'ACTIVE');

  return (
    <div className="space-y-6">
      <PageHeader title="My businesses" description="Choose a business to open its dashboard using your permissions in that business." />
      <Card>
        <CardHeader>
          <CardTitle>Your businesses</CardTitle>
          <CardDescription>Only businesses where you have an active membership appear here. Access to each dashboard depends on your role.</CardDescription>
        </CardHeader>
        <CardContent>
          {memberships.length === 0 ? <EmptyState icon={Building} title="No active businesses" description="Ask a business administrator to add you." /> : (
            <ul className="divide-y rounded-lg border">
              {memberships.map((m) => (
                <li key={m.tenantId} className="flex items-center gap-3 px-3 py-3">
                  <Avatar name={m.tenantName} seed={m.tenantId} shape="square" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{m.tenantName}{m.tenantId === session.tenant?.id ? ' (current)' : ''}</p>
                    <p className="truncate text-xs text-muted-foreground">{m.roleName}</p>
                  </div>
                  <Button size="sm" variant="outline" loading={opening === m.tenantId} disabled={!!opening} onClick={() => void open(m.tenantId, m.tenantName)}>
                    Open <ArrowRight />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {session.user.isPlatformAdmin && <p className="text-sm text-muted-foreground">Platform administrators can also <Link className="text-primary underline" to="/platform/tenants">view all business accounts</Link>. Membership is still required to open their dashboards.</p>}
    </div>
  );
}
