import { toast } from 'sonner';
import { FolderKanban } from 'lucide-react';
import { enumLabel } from '@splec/shared';
import { apiErrorMessage } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { usePortalAdminProjects, useUpdateProjectPortalVisibility } from '../api';

/** Per-project "Visible in client portal" toggles for one client. */
export function ProjectVisibilityList({ clientId, clientName }: { clientId: string; clientName: string }) {
  const q = usePortalAdminProjects(clientId);
  const update = useUpdateProjectPortalVisibility();

  if (q.isLoading) return <Skeleton className="h-24 w-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />;
  if (!q.data?.length) {
    return <EmptyState icon={FolderKanban} title="No projects for this client" description={`Projects linked to ${clientName} will appear here.`} compact />;
  }

  return (
    <ul className="divide-y rounded-lg border">
      {q.data.map((p) => {
        const toggle = (
          <Switch
            checked={p.clientPortalVisible}
            disabled={!p.canManage || (update.isPending && update.variables?.id === p.id)}
            aria-label={`Show ${p.name} in ${clientName}’s portal`}
            onCheckedChange={(v) =>
              update.mutate(
                { id: p.id, clientPortalVisible: v },
                {
                  onSuccess: () => toast.success(v ? `${p.name} is now visible to ${clientName}` : `${p.name} is hidden from ${clientName}`),
                  onError: (e) => toast.error('Couldn’t update the project', { description: apiErrorMessage(e) }),
                },
              )
            }
          />
        );
        return (
          <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <span className="truncate">{p.name}</span>
                <Badge variant="outline" className="font-mono">
                  {p.code}
                </Badge>
              </p>
              <p className="text-xs text-muted-foreground">
                {enumLabel(p.status)} · {p.clientVisibleTasks === 1 ? '1 task shared' : `${p.clientVisibleTasks} tasks shared`}
              </p>
            </div>
            {p.canManage ? (
              toggle
            ) : (
              <Tooltip content="Only the project manager, project leads or admins can change this">
                <span tabIndex={0}>{toggle}</span>
              </Tooltip>
            )}
          </li>
        );
      })}
    </ul>
  );
}
