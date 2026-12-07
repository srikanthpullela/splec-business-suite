import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Grid3x3, Lock, Pencil, Plus, Shield, ShieldCheck, Trash, Users } from 'lucide-react';
import type { PermissionKey, RoleDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth, useSession } from '@/lib/auth';
import { cn, pluralize } from '@/lib/utils';
import { useDeleteRole, usePermissionCatalog, useRoles, useUpdateRole } from '@/features/people/api';
import { CreateRoleDialog, EditRoleDialog } from './people-admin/RoleDialogs';
import { MatrixOverview, PermissionEditor } from './people-admin/PermissionMatrix';

export default function RolesPage() {
  const { can } = useAuth();
  const canManage = can('roles.manage');
  const roles = useRoles();
  const catalog = usePermissionCatalog();
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') === 'matrix' ? 'matrix' : 'editor';
  const [creating, setCreating] = useState(sp.get('new') === '1' && canManage);

  const setParam = (key: string, value: string | null) =>
    setSp(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );

  const loading = roles.isLoading || catalog.isLoading;
  const error = roles.error ?? catalog.error;

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="Decide what each role can see and do. Changes apply to everyone with the role on their next request."
        actions={
          <>
            <Tabs value={view} onValueChange={(v) => setParam('view', v === 'matrix' ? 'matrix' : null)}>
              <TabsList variant="pill">
                <TabsTrigger value="editor">
                  <ShieldCheck /> Editor
                </TabsTrigger>
                <TabsTrigger value="matrix">
                  <Grid3x3 /> Matrix overview
                </TabsTrigger>
              </TabsList>
            </Tabs>
            {canManage && (
              <Button onClick={() => setCreating(true)}>
                <Plus /> New role
              </Button>
            )}
          </>
        }
      />
      {loading ? (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-[32rem] rounded-xl" />
        </div>
      ) : error || !roles.data || !catalog.data ? (
        <ErrorState error={error} onRetry={() => (roles.refetch(), catalog.refetch())} />
      ) : view === 'matrix' ? (
        <MatrixOverview groups={catalog.data} roles={roles.data} />
      ) : (
        <RoleEditor roles={roles.data} selectedId={sp.get('role')} onSelect={(id) => setParam('role', id)} canManage={canManage} />
      )}
      {canManage && roles.data && (
        <CreateRoleDialog
          open={creating}
          onOpenChange={(o) => {
            setCreating(o);
            if (!o && sp.get('new')) setParam('new', null);
          }}
          roles={roles.data}
          onCreated={(r) =>
            setSp(
              (p) => {
                p.set('role', r.id);
                p.delete('view');
                p.delete('new');
                return p;
              },
              { replace: true },
            )
          }
        />
      )}
    </>
  );
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

function RoleEditor({
  roles,
  selectedId,
  onSelect,
  canManage,
}: {
  roles: RoleDto[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  canManage: boolean;
}) {
  const session = useSession();
  const catalog = usePermissionCatalog();
  const update = useUpdateRole();
  const remove = useDeleteRole();
  const role = roles.find((r) => r.id === selectedId) ?? roles.find((r) => r.key === 'admin') ?? roles[0]!;
  const savedKey = `${role.id}:${role.permissions.join(',')}`;
  // Keyed on content so background refetches don't wipe an in-progress draft.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const saved = useMemo(() => new Set<string>(role.permissions), [savedKey]);
  const [draft, setDraft] = useState<Set<string>>(saved);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [editing, setEditing] = useState<RoleDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => setDraft(new Set(saved)), [saved]);

  const dirty = !sameSet(draft, saved);
  const locked = role.isLocked;
  const editable = canManage && !locked;
  const isOwnRole = session.membership?.roleId === role.id && !session.membership?.isOwner;
  const added = [...draft].filter((p) => !saved.has(p)).length;
  const removed = [...saved].filter((p) => !draft.has(p)).length;

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const select = (id: string) => {
    if (id === role.id) return;
    if (dirty) setPendingSwitch(id);
    else onSelect(id);
  };

  const save = () =>
    update
      .mutateAsync({ id: role.id, body: { permissions: [...draft] as PermissionKey[] } })
      .then(() => toast.success(`${role.name} updated`, { description: `${added} added · ${removed} removed. ${pluralize(role.memberCount, 'member')} affected.` }))
      .catch((err) => toast.error("Couldn't save permissions", { description: apiErrorMessage(err) }));

  const deleteBlocked = role.memberCount > 0 ? `Reassign its ${pluralize(role.memberCount, 'member')} first` : role.pendingInvitations > 0 ? 'Revoke its pending invitations first' : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
      <nav aria-label="Roles" className="space-y-1 lg:sticky lg:top-4 lg:self-start">
        {roles.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => select(r.id)}
            aria-current={r.id === role.id ? 'true' : undefined}
            className={cn(
              'flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
              r.id === role.id ? 'border-primary/40 bg-primary-soft/50' : 'border-transparent hover:bg-subtle',
            )}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-muted-foreground">
              {r.isLocked ? <Lock className="size-4" /> : r.isSystem ? <ShieldCheck className="size-4" /> : <Shield className="size-4" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{r.name}</span>
              <span className="block text-xs text-muted-foreground">
                {pluralize(r.memberCount, 'member')} · {r.permissions.length} permissions
              </span>
            </span>
            {!r.isSystem && <Badge variant="outline">Custom</Badge>}
          </button>
        ))}
      </nav>

      <section className="min-w-0 space-y-4" aria-label={`${role.name} permissions`}>
        <Card className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{role.name}</h2>
                <Badge variant={role.isSystem ? 'secondary' : 'outline'}>{role.isSystem ? 'System' : 'Custom'}</Badge>
                {locked && (
                  <Badge variant="neutral">
                    <Lock className="size-3" /> Locked
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{role.description || 'No description'}</p>
              <p className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3.5" /> {pluralize(role.memberCount, 'member')}
                </span>
                {role.pendingInvitations > 0 && <span>{pluralize(role.pendingInvitations, 'pending invitation')}</span>}
                <code>{role.key}</code>
              </p>
            </div>
            {canManage && !locked && (
              <div className="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditing(role)}>
                  <Pencil /> Edit details
                </Button>
                {!role.isSystem && (
                  <Tooltip content={deleteBlocked} disabled={!deleteBlocked}>
                    <span>
                      <Button variant="outline" size="sm" className="text-destructive" disabled={!!deleteBlocked} onClick={() => setDeleting(true)}>
                        <Trash /> Delete
                      </Button>
                    </span>
                  </Tooltip>
                )}
              </div>
            )}
          </div>
        </Card>

        {locked && (
          <Alert variant="info" title="The Company Owner role can't be edited">
            Owners always have every permission — including billing and permissions management — so a company can never lock itself out.
            Ownership transfer will be available as a separate action.
          </Alert>
        )}
        {role.key === 'client' && !locked && (
          <Alert variant="info" title="Reserved for the client portal">
            Client users are your customers. Granting internal permissions to this role gives them access to your company's data.
          </Alert>
        )}
        {isOwnRole && canManage && (
          <Alert variant="warning" title="This is your own role">
            You can't remove “Create & edit custom roles” from it, so you don't lock yourself out.
          </Alert>
        )}
        {!canManage && <Alert variant="info">You can view permissions but not change them.</Alert>}

        <PermissionEditor groups={catalog.data ?? []} selected={draft} saved={saved} disabled={!editable || update.isPending} onChange={setDraft} />

        {editable && dirty && (
          <div className="sticky bottom-4 z-10 flex flex-col gap-2 rounded-xl border bg-popover p-3 shadow-lg sm:flex-row sm:items-center">
            <p className="flex-1 text-sm">
              <span className="font-medium">Unsaved changes</span>
              <span className="text-muted-foreground">
                {' '}
                · {added} added, {removed} removed · affects {pluralize(role.memberCount, 'member')}
              </span>
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setDraft(new Set(saved))} disabled={update.isPending}>
                Discard
              </Button>
              <Button onClick={save} loading={update.isPending}>
                Save changes
              </Button>
            </div>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={!!pendingSwitch}
        onOpenChange={(o) => !o && setPendingSwitch(null)}
        title="Discard unsaved changes?"
        description={`Your changes to ${role.name} haven't been saved.`}
        confirmLabel="Discard"
        destructive
        onConfirm={() => {
          setDraft(new Set(saved));
          onSelect(pendingSwitch!);
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${role.name}?`}
        description="This custom role will be permanently removed."
        confirmLabel="Delete role"
        destructive
        onConfirm={() =>
          remove
            .mutateAsync(role.id)
            .then(() => {
              toast.success('Role deleted');
              onSelect(roles.find((r) => r.key === 'admin')?.id ?? roles[0]!.id);
            })
            .catch((err) => {
              toast.error("Couldn't delete role", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
      <EditRoleDialog role={editing} onClose={() => setEditing(null)} />
    </div>
  );
}
