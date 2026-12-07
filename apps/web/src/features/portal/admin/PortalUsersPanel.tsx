import { useState } from 'react';
import { toast } from 'sonner';
import { MailPlus, RotateCw, UserMinus, UserPlus, Users, X } from 'lucide-react';
import type { InvitePortalUserResponse, PortalInvitationDto, PortalUserDto } from '@splec/shared';
import { apiErrorMessage } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/utils';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { useClientPortalUsers, useResendPortalInvitation, useRevokePortalInvitation, useRevokePortalUser } from '../api';
import { InviteLinkView } from './InvitePortalUserDialog';

/** Portal users and pending invitations of one client, with revoke / resend. */
export function PortalUsersPanel({ clientId, clientName, onInvite }: { clientId: string; clientName: string; onInvite: () => void }) {
  const q = useClientPortalUsers(clientId);
  const revokeUser = useRevokePortalUser();
  const revokeInvite = useRevokePortalInvitation();
  const resend = useResendPortalInvitation();
  const [revoking, setRevoking] = useState<PortalUserDto | null>(null);
  const [cancelling, setCancelling] = useState<PortalInvitationDto | null>(null);
  const [resent, setResent] = useState<InvitePortalUserResponse | null>(null);

  if (q.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />;
  const { users, invitations } = q.data;

  if (!users.length && !invitations.length) {
    return (
      <EmptyState
        icon={Users}
        title="No one has portal access yet"
        description={`Invite people from ${clientName} so they can follow progress, pay invoices and raise requests.`}
        action={
          <Button size="sm" onClick={onInvite}>
            <UserPlus /> Invite
          </Button>
        }
        compact
      />
    );
  }

  return (
    <>
      <ul className="divide-y rounded-lg border">
        {users.map((u) => (
          <li key={u.membershipId} className="flex items-center gap-3 px-3 py-2.5">
            <Avatar name={u.name} seed={u.userId} size="md" />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <span className="truncate">{u.name}</span>
                {u.status === 'ACTIVE' ? <Badge variant="success">Active</Badge> : <Badge variant="neutral">Suspended</Badge>}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {u.email} · {u.lastActiveAt ? `active ${formatRelative(u.lastActiveAt)}` : `joined ${formatDate(u.joinedAt)}`}
              </p>
            </div>
            <Tooltip content="Revoke portal access">
              <Button variant="ghost" size="icon-sm" aria-label={`Revoke portal access for ${u.name}`} onClick={() => setRevoking(u)}>
                <UserMinus />
              </Button>
            </Tooltip>
          </li>
        ))}
        {invitations.map((i) => (
          <li key={i.id} className="flex items-center gap-3 px-3 py-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-dashed text-muted-foreground">
              <MailPlus className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <span className="truncate">{i.email}</span>
                {i.status === 'PENDING' ? <Badge variant="warning">Invited</Badge> : <Badge variant="neutral">Expired</Badge>}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {i.status === 'PENDING' ? `Link expires ${formatRelative(i.expiresAt)}` : `Expired ${formatRelative(i.expiresAt)}`}
                {i.invitedByName ? ` · invited by ${i.invitedByName}` : ''}
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              <Tooltip content="Send a new link">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Resend invitation to ${i.email}`}
                  disabled={resend.isPending}
                  onClick={() =>
                    resend.mutate(
                      { clientId, invitationId: i.id },
                      { onSuccess: setResent, onError: (e) => toast.error('Couldn’t resend the invitation', { description: apiErrorMessage(e) }) },
                    )
                  }
                >
                  <RotateCw />
                </Button>
              </Tooltip>
              <Tooltip content="Cancel invitation">
                <Button variant="ghost" size="icon-sm" aria-label={`Cancel invitation for ${i.email}`} onClick={() => setCancelling(i)}>
                  <X />
                </Button>
              </Tooltip>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        destructive
        title={`Revoke portal access for ${revoking?.name ?? ''}?`}
        description={`They’ll lose access to ${clientName}’s portal immediately. You can invite them again later.`}
        confirmLabel="Revoke access"
        onConfirm={() =>
          revokeUser
            .mutateAsync({ clientId, membershipId: revoking!.membershipId })
            .then(() => toast.success('Portal access revoked'))
            .catch((e) => {
              toast.error('Couldn’t revoke access', { description: apiErrorMessage(e) });
              throw e;
            })
        }
      />
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        destructive
        title="Cancel this invitation?"
        description={`The link sent to ${cancelling?.email ?? ''} will stop working.`}
        confirmLabel="Cancel invitation"
        cancelLabel="Keep"
        onConfirm={() =>
          revokeInvite
            .mutateAsync({ clientId, invitationId: cancelling!.id })
            .then(() => toast.success('Invitation cancelled'))
            .catch((e) => {
              toast.error('Couldn’t cancel the invitation', { description: apiErrorMessage(e) });
              throw e;
            })
        }
      />
      <Dialog open={!!resent} onOpenChange={(o) => !o && setResent(null)}>
        <DialogContent size="md">{resent && <InviteLinkView response={resent} clientName={clientName} onDone={() => setResent(null)} />}</DialogContent>
      </Dialog>
    </>
  );
}
