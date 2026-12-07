import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Check, ExternalLink, Search, UserPlus, Users, X } from 'lucide-react';
import type { PortalClientSummaryDto } from '@splec/shared';
import { cn, formatRelative } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { usePortalClients } from './api';
import { InvitePortalUserDialog } from './admin/InvitePortalUserDialog';
import { PortalUsersPanel } from './admin/PortalUsersPanel';
import { ProjectVisibilityList } from './admin/ProjectVisibilityList';

const CAN_SEE = [
  'Projects you share — status, progress, dates and milestones',
  'Tasks you mark “Visible to client”, with the assignee’s first name',
  'Replies you post to the client from a task, and their own messages',
  'Issued invoices, payments & receipts — with online payment when enabled',
  'Quotations sent to them, which they can accept or decline',
  'Their own support requests',
];
const NEVER_SEES = [
  'Internal comments, task descriptions, estimates and time logs',
  'Projects or tasks you haven’t shared, and other clients’ data',
  'Draft or cancelled invoices, expenses, budgets and margins',
  'Team members’ emails, rates and internal health flags (at risk shows as “In progress”)',
];

export default function PortalSettingsPage() {
  const [sp, setSp] = useSearchParams();
  const [search, setSearch] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const q = usePortalClients();
  const all = useMemo(() => q.data ?? [], [q.data]);
  const term = search.trim().toLowerCase();
  const clients = term ? all.filter((c) => c.name.toLowerCase().includes(term)) : all;
  const selectedId = sp.get('client') ?? undefined;
  const selected = all.find((c) => c.id === selectedId);

  const select = useCallback(
    (id: string) =>
      setSp(
        (p) => {
          p.set('client', id);
          return p;
        },
        { replace: true },
      ),
    [setSp],
  );

  // Default to the first client (clients already using the portal are listed first).
  useEffect(() => {
    if (!selectedId && all.length) select(all[0]!.id);
  }, [selectedId, all, select]);

  const totals = useMemo(
    () => all.reduce((acc, c) => ({ users: acc.users + c.activeUsers, invites: acc.invites + c.pendingInvitations }), { users: 0, invites: 0 }),
    [all],
  );

  return (
    <>
      <PageHeader
        title="Client portal"
        description="Give clients a secure, branded place to follow their projects, pay invoices, approve quotes and raise support requests."
        actions={
          <Button onClick={() => setInviteOpen(true)} disabled={!all.length}>
            <UserPlus /> Invite client user
          </Button>
        }
      />

      <Card className="mb-6">
        <CardContent className="grid gap-6 pt-5 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-semibold">What clients can see</p>
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              {CAN_SEE.map((t) => (
                <li key={t} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-success" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-semibold">What they never see</p>
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              {NEVER_SEES.map((t) => (
                <li key={t} className="flex gap-2">
                  <X className="mt-0.5 size-4 shrink-0 text-destructive" /> {t}
                </li>
              ))}
            </ul>
            <p className="pt-1 text-xs text-muted-foreground">
              Portal branding uses your company logo and brand colour from{' '}
              <Link to="/settings/company" className="font-medium text-foreground underline-offset-2 hover:underline">
                Company settings
              </Link>
              .
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card className="self-start">
          <CardHeader className="gap-3">
            <div className="flex items-center justify-between">
              <CardTitle>Clients</CardTitle>
              {!q.isLoading && (
                <span className="text-xs text-muted-foreground">
                  {totals.users} users · {totals.invites} invited
                </span>
              )}
            </div>
            <Input leading={<Search className="size-4" />} placeholder="Search clients" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search clients" />
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {q.isLoading ? (
              <div className="space-y-2 px-3 pb-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : q.error ? (
              <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
            ) : clients.length === 0 ? (
              <EmptyState
                icon={Users}
                title={search ? 'No matching clients' : 'No clients yet'}
                description={search ? 'Try another name.' : 'Add clients in CRM, then invite their people to the portal.'}
                compact
              />
            ) : (
              <ul className="max-h-[560px] space-y-0.5 overflow-y-auto" role="listbox" aria-label="Clients">
                {clients.map((c) => (
                  <ClientRow key={c.id} client={c} active={c.id === selectedId} onSelect={() => select(c.id)} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {selected ? (
          <div className="space-y-6">
            <Card>
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                <div className="space-y-1">
                  <CardTitle>People at {selected.name}</CardTitle>
                  <CardDescription>Who can sign in to {selected.name}’s portal.</CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" asChild>
                    <Link to={`/crm/clients/${selected.id}`}>
                      Client record <ExternalLink />
                    </Link>
                  </Button>
                  <Button size="sm" onClick={() => setInviteOpen(true)}>
                    <UserPlus /> Invite
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <PortalUsersPanel clientId={selected.id} clientName={selected.name} onInvite={() => setInviteOpen(true)} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Shared projects</CardTitle>
                <CardDescription>
                  Only projects switched on here appear in {selected.name}’s portal. Inside a project, share individual tasks from the task drawer (“Visible to client”).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ProjectVisibilityList clientId={selected.id} clientName={selected.name} />
              </CardContent>
            </Card>
          </div>
        ) : (
          !q.isLoading &&
          clients.length > 0 && (
            <Card>
              <EmptyState icon={Users} title="Select a client" description="Choose a client to manage who can sign in and which projects they can see." />
            </Card>
          )
        )}
      </div>

      <InvitePortalUserDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        clientId={selected?.id}
        clientName={selected?.name}
        clients={all.map((c) => ({ id: c.id, name: c.name }))}
      />
    </>
  );
}

function ClientRow({ client, active, onSelect }: { client: PortalClientSummaryDto; active: boolean; onSelect: () => void }) {
  return (
    <li role="option" aria-selected={active}>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
          active ? 'bg-primary-soft text-primary-soft-foreground' : 'hover:bg-accent',
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{client.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {client.visibleProjects}/{client.totalProjects} projects shared
            {client.lastActiveAt ? ` · active ${formatRelative(client.lastActiveAt)}` : ''}
          </span>
        </span>
        <span className="flex shrink-0 gap-1">
          {client.activeUsers > 0 && <Badge variant="success">{client.activeUsers}</Badge>}
          {client.pendingInvitations > 0 && <Badge variant="warning">{client.pendingInvitations} invited</Badge>}
        </span>
      </button>
    </li>
  );
}
