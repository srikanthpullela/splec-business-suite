import { useState } from 'react';
import { Link } from 'react-router';
import { Globe, Settings2, UserPlus } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useClientPortalUsers } from '@/features/portal/api';
import { InvitePortalUserDialog } from '@/features/portal/admin/InvitePortalUserDialog';
import { PortalUsersPanel } from '@/features/portal/admin/PortalUsersPanel';

/**
 * "Client portal" card on the client page: who from this client can sign in, pending invitations,
 * invite / revoke. Renders nothing without `portal.manage`.
 */
export function ClientPortalAccessCard({ clientId, clientName }: { clientId: string; clientName: string }) {
  const { can } = useAuth();
  if (!can('portal.manage')) return null;
  return <PortalAccessCard clientId={clientId} clientName={clientName} />;
}

function PortalAccessCard({ clientId, clientName }: { clientId: string; clientName: string }) {
  const [inviteOpen, setInviteOpen] = useState(false);
  const q = useClientPortalUsers(clientId);
  const shared = q.data?.visibleProjects;

  return (
    <Card className="mt-6">
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <Globe className="size-4 text-muted-foreground" /> Client portal
          </CardTitle>
          <CardDescription>
            People from {clientName} who can sign in to follow projects, pay invoices and raise requests
            {shared !== undefined && ` · ${shared === 1 ? '1 project' : `${shared} projects`} shared`}.
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" asChild>
            <Link to={`/settings/client-portal?client=${clientId}`}>
              <Settings2 /> Visibility
            </Link>
          </Button>
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            <UserPlus /> Invite
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <PortalUsersPanel clientId={clientId} clientName={clientName} onInvite={() => setInviteOpen(true)} />
      </CardContent>
      <InvitePortalUserDialog open={inviteOpen} onOpenChange={setInviteOpen} clientId={clientId} clientName={clientName} />
    </Card>
  );
}
