import { useState } from 'react';
import { Trash, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { PROJECT_MEMBER_ROLES, enumLabel, type ProjectDetailDto, type ProjectMemberRole } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Select, enumOptions } from '@/components/ui/select';
import { apiErrorMessage } from '@/lib/api';
import { pluralize } from '@/lib/utils';
import { useAddProjectMember, useMemberOptions, useRemoveProjectMember, useUpdateProjectMember } from '../api';

const roleOptions = enumOptions(PROJECT_MEMBER_ROLES, enumLabel);
const ROLE_HELP: Record<ProjectMemberRole, string> = {
  MANAGER: 'Full control of the project',
  LEAD: 'Can edit the project, team and milestones',
  MEMBER: 'Works on tasks',
  VIEWER: 'Read-only access',
};

export function TeamTab({ project }: { project: ProjectDetailDto }) {
  const canManage = project.canManage;
  const members = useMemberOptions();
  const add = useAddProjectMember(project.id);
  const update = useUpdateProjectMember(project.id);
  const remove = useRemoveProjectMember(project.id);
  const [newMember, setNewMember] = useState('');
  const [newRole, setNewRole] = useState<ProjectMemberRole>('MEMBER');
  const [removing, setRemoving] = useState<{ membershipId: string; name: string } | null>(null);
  const available = members.options.filter((m) => !project.members.some((pm) => pm.membershipId === m.membershipId));

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Team</CardTitle>
          <CardDescription>{pluralize(project.members.length, 'person', 'people')} on this project. Assigning a task to someone adds them automatically.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y border-t">
            {project.members.map((m) => {
              const isManager = m.membershipId === project.manager?.membershipId;
              return (
                <li key={m.id} className="flex items-center gap-3 px-6 py-3">
                  <Avatar name={m.member.name} src={m.member.avatarUrl} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {m.member.name} {isManager && <Badge variant="default" className="ml-1">Project manager</Badge>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {m.member.email} · {pluralize(m.openTaskCount, 'open task')}
                    </p>
                  </div>
                  {canManage && !isManager ? (
                    <>
                      <Select
                        className="h-8 w-32 text-sm"
                        aria-label={`Role of ${m.member.name}`}
                        value={m.role}
                        options={roleOptions.filter((o) => o.value !== 'MANAGER' || m.role === 'MANAGER')}
                        onChange={(e) =>
                          update.mutate(
                            { membershipId: m.membershipId, role: e.target.value as ProjectMemberRole },
                            { onSuccess: () => toast.success('Role updated'), onError: (err) => toast.error("Couldn't change the role", { description: apiErrorMessage(err) }) },
                          )
                        }
                      />
                      <Button size="icon-sm" variant="ghost" aria-label={`Remove ${m.member.name}`} onClick={() => setRemoving({ membershipId: m.membershipId, name: m.member.name })}>
                        <Trash />
                      </Button>
                    </>
                  ) : (
                    <Badge variant="neutral" title={ROLE_HELP[m.role]}>
                      {enumLabel(m.role)}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Add people</CardTitle>
            <CardDescription>{members.degraded ? 'The team directory is unavailable right now.' : ROLE_HELP[newRole]}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Select aria-label="Person" value={newMember} onChange={(e) => setNewMember(e.target.value)} placeholder={available.length ? 'Select a person' : 'Everyone is already on the team'} options={available.map((m) => ({ value: m.membershipId, label: m.name }))} />
            <Select aria-label="Role" value={newRole} onChange={(e) => setNewRole(e.target.value as ProjectMemberRole)} options={roleOptions.filter((o) => o.value !== 'MANAGER')} />
            <Button
              className="w-full"
              disabled={!newMember}
              loading={add.isPending}
              onClick={() =>
                add.mutate(
                  { membershipId: newMember, role: newRole },
                  {
                    onSuccess: () => {
                      toast.success('Added to the team');
                      setNewMember('');
                    },
                    onError: (e) => toast.error("Couldn't add the person", { description: apiErrorMessage(e) }),
                  },
                )
              }
            >
              <UserPlus /> Add to project
            </Button>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        destructive
        title={`Remove ${removing?.name} from the project?`}
        description="Their tasks stay assigned to them. They lose access to the project if they can only see assigned projects."
        confirmLabel="Remove"
        onConfirm={() =>
          removing &&
          remove
            .mutateAsync(removing.membershipId)
            .then(() => toast.success('Removed from the team'))
            .catch((e) => toast.error("Couldn't remove the person", { description: apiErrorMessage(e) }))
        }
      />
    </div>
  );
}
