import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Ban, Mail, RotateCw, Search, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { enumLabel, type CreateInvitationResponse, type EmployeeDto, type InvitationDto, type InvitationStatus } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { formatDate, formatRelative } from '@/lib/utils';
import { useDepartments, useEmployees, useInvitations, useResendInvitation, useRevokeInvitation, useRoles } from './api';
import { InviteLinkResult } from './components';
import { InviteDialog } from './InviteDialog';

export default function EmployeesPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'invitations' ? 'invitations' : 'members';
  const inviteOpen = sp.get('new') === '1';
  const setInviteOpen = (open: boolean) =>
    setSp(
      (p) => {
        if (open) p.set('new', '1');
        else p.delete('new');
        return p;
      },
      { replace: true },
    );

  return (
    <>
      <PageHeader
        title="Employees"
        description="Everyone in your company, their roles, and pending invitations."
        actions={
          can('employees.invite') && (
            <Button onClick={() => setInviteOpen(true)}>
              <UserPlus /> Invite people
            </Button>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={(v) =>
          setSp(
            () => {
              const next = new URLSearchParams();
              if (v === 'invitations') next.set('tab', v);
              return next;
            },
            { replace: true },
          )
        }
      >
        <TabsList>
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="invitations">Invitations</TabsTrigger>
        </TabsList>
        <TabsContent value="members">
          <MembersTab onInvite={can('employees.invite') ? () => setInviteOpen(true) : undefined} />
        </TabsContent>
        <TabsContent value="invitations">
          <InvitationsTab canManage={can('employees.invite')} onInvite={() => setInviteOpen(true)} />
        </TabsContent>
      </Tabs>
      {can('employees.invite') && <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />}
    </>
  );
}

function MembersTab({ onInvite }: { onInvite?: () => void }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { params, filter, setFilter, setPage, setPageSize, setSort, setSearch } = useListParams({ pageSize: 20 });
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const departmentId = filter('departmentId');
  const roleId = filter('roleId');
  const status = filter('status') as 'ACTIVE' | 'SUSPENDED' | undefined;
  const q = useEmployees({ ...params, departmentId, roleId, status });
  const departments = useDepartments();
  const roles = useRoles(can('roles.view'));
  const filtered = !!(params.q || departmentId || roleId || status);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="md:max-w-xs md:flex-1">
          <Input
            leading={<Search />}
            placeholder="Search name, email, code…"
            value={search}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search employees"
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 md:flex md:flex-1">
          <Select
            aria-label="Filter by department"
            value={departmentId ?? ''}
            onChange={(e) => setFilter('departmentId', e.target.value || undefined)}
            placeholder="All departments"
            options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
          />
          {can('roles.view') && (
            <Select
              aria-label="Filter by role"
              value={roleId ?? ''}
              onChange={(e) => setFilter('roleId', e.target.value || undefined)}
              placeholder="All roles"
              options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.name }))}
            />
          )}
          <Select
            aria-label="Filter by status"
            value={status ?? ''}
            onChange={(e) => setFilter('status', e.target.value || undefined)}
            placeholder="Active & deactivated"
            options={[
              { value: 'ACTIVE', label: 'Active' },
              { value: 'SUSPENDED', label: 'Deactivated' },
            ]}
          />
        </div>
      </div>
      <DataTable<EmployeeDto>
        label="Employees"
        data={q.data}
        loading={q.isLoading || q.isFetching}
        error={q.error}
        onRetry={q.refetch}
        getRowId={(e) => e.membershipId}
        onRowClick={(e) => navigate(`/people/employees/${e.membershipId}`)}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        rowClassName={(e) => (e.status === 'SUSPENDED' ? 'opacity-70' : undefined)}
        emptyState={
          filtered ? (
            <EmptyState icon={Search} title="No matching people" description="Try a different search or clear the filters." compact />
          ) : (
            <EmptyState
              icon={Users}
              title="It's just you so far"
              description="Invite your team to collaborate on projects, tasks and clients."
              action={onInvite && <Button onClick={onInvite}><UserPlus /> Invite people</Button>}
            />
          )
        }
        columns={[
          {
            id: 'name',
            header: 'Name',
            sortable: true,
            cell: (e) => (
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={e.name} src={e.avatarUrl} seed={e.userId} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 truncate font-medium">
                    {e.name}
                    {e.employeeCode && <span className="text-xs font-normal text-muted-foreground">{e.employeeCode}</span>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{e.email}</div>
                </div>
              </div>
            ),
          },
          {
            id: 'role',
            header: 'Role',
            cell: (e) => <Badge variant={e.isOwner ? 'primary' : e.role.key === 'client' ? 'info' : 'secondary'}>{e.role.name}</Badge>,
          },
          { id: 'department', header: 'Department', hideOnMobile: true, cell: (e) => e.department?.name ?? <span className="text-muted-foreground">—</span> },
          { id: 'designation', header: 'Designation', hideOnMobile: true, cell: (e) => e.designation ?? <span className="text-muted-foreground">—</span> },
          {
            id: 'status',
            header: 'Status',
            cell: (e) => (
              <div className="flex flex-wrap gap-1">
                <StatusBadge status={e.status} label={e.status === 'SUSPENDED' ? 'Deactivated' : 'Active'} />
                {e.status === 'ACTIVE' && e.employmentStatus !== 'ACTIVE' && <StatusBadge status={e.employmentStatus} dot={false} />}
              </div>
            ),
          },
          {
            id: 'joinedAt',
            header: 'Joined',
            sortable: true,
            hideOnMobile: true,
            cell: (e) => <span className="text-muted-foreground">{formatDate(e.joiningDate ?? e.joinedAt)}</span>,
          },
        ]}
      />
    </div>
  );
}

const INVITE_FILTERS: { value: InvitationStatus | 'ALL'; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'REVOKED', label: 'Revoked' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'ALL', label: 'All' },
];

function InvitationsTab({ canManage, onInvite }: { canManage: boolean; onInvite: () => void }) {
  const [status, setStatus] = useState<InvitationStatus | 'ALL'>('PENDING');
  const q = useInvitations(status === 'ALL' ? undefined : status);
  const resend = useResendInvitation();
  const revoke = useRevokeInvitation();
  const [revoking, setRevoking] = useState<InvitationDto | null>(null);
  const [resent, setResent] = useState<CreateInvitationResponse | null>(null);

  const doResend = (inv: InvitationDto) =>
    resend
      .mutateAsync(inv.id)
      .then(setResent)
      .catch((err) => toast.error("Couldn't resend invitation", { description: apiErrorMessage(err) }));

  return (
    <div className="space-y-4">
      <Tabs value={status} onValueChange={(v) => setStatus(v as InvitationStatus | 'ALL')}>
        <TabsList variant="pill">
          {INVITE_FILTERS.map((f) => (
            <TabsTrigger key={f.value} value={f.value}>
              {f.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <DataTable<InvitationDto>
        label="Invitations"
        data={q.data}
        loading={q.isLoading || q.isFetching}
        error={q.error}
        onRetry={q.refetch}
        getRowId={(i) => i.id}
        emptyState={
          <EmptyState
            icon={Mail}
            compact
            title={status === 'PENDING' ? 'No pending invitations' : `No ${status === 'ALL' ? '' : enumLabel(status).toLowerCase() + ' '}invitations`}
            description={status === 'PENDING' ? 'Invite teammates and they’ll show up here until they accept.' : undefined}
            action={canManage && status === 'PENDING' ? <Button size="sm" onClick={onInvite}><UserPlus /> Invite people</Button> : undefined}
          />
        }
        columns={[
          { id: 'email', header: 'Email', cell: (i) => <span className="font-medium">{i.email}</span> },
          { id: 'role', header: 'Role', cell: (i) => <Badge variant="secondary">{i.role.name}</Badge> },
          {
            id: 'department',
            header: 'Department',
            hideOnMobile: true,
            cell: (i) => (
              <span className="text-muted-foreground">{[i.department?.name, i.designation].filter(Boolean).join(' · ') || '—'}</span>
            ),
          },
          { id: 'invitedBy', header: 'Invited by', hideOnMobile: true, cell: (i) => i.invitedBy?.name ?? '—' },
          { id: 'status', header: 'Status', cell: (i) => <StatusBadge status={i.status} /> },
          {
            id: 'when',
            header: 'When',
            hideOnMobile: true,
            cell: (i) => (
              <span className="text-xs text-muted-foreground">
                {i.status === 'ACCEPTED' && i.acceptedAt
                  ? `Accepted ${formatRelative(i.acceptedAt)}`
                  : i.status === 'PENDING'
                    ? `Expires ${formatRelative(i.expiresAt)}`
                    : `Sent ${formatDate(i.createdAt)}`}
              </span>
            ),
          },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (i) =>
              canManage && (i.status === 'PENDING' || i.status === 'EXPIRED') ? (
                <div className="flex justify-end gap-1">
                  <Tooltip content="Generate a new link and extend by 7 days">
                    <Button size="sm" variant="ghost" onClick={() => doResend(i)} loading={resend.isPending && resend.variables === i.id}>
                      <RotateCw /> Resend
                    </Button>
                  </Tooltip>
                  {i.status === 'PENDING' && (
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRevoking(i)}>
                      <Ban /> Revoke
                    </Button>
                  )}
                </div>
              ) : null,
          },
        ]}
      />

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke invitation?"
        description={revoking ? `The link sent to ${revoking.email} will stop working immediately.` : undefined}
        confirmLabel="Revoke"
        destructive
        onConfirm={() =>
          revoke
            .mutateAsync(revoking!.id)
            .then(() => toast.success('Invitation revoked'))
            .catch((err) => {
              toast.error("Couldn't revoke invitation", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />

      <Dialog open={!!resent} onOpenChange={(o) => !o && setResent(null)}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>New invitation link</DialogTitle>
            <DialogDescription>The previous link no longer works.</DialogDescription>
          </DialogHeader>
          {resent && <InviteLinkResult email={resent.invitation.email} inviteUrl={resent.inviteUrl} emailSent={resent.emailSent} />}
          <DialogFooter>
            <Button onClick={() => setResent(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
