import { ArrowRight, Inbox, Plus, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import type { TaskDto, TaskStatus } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, pluralize } from '@/lib/utils';
import { useQuickUpdateTask, useTasks } from '../api';
import { AssigneeAvatar, DueDate, PRIORITY_META, PriorityIcon, STATUS_ACCENT, STATUS_LABEL, TaskTypeIcon } from './meta';

const LIMIT = 100;

/** Sorted by priority (highest first), then board position. */
function sortBacklog(a: TaskDto, b: TaskDto) {
  return PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank || a.position - b.position;
}

export interface BacklogListProps {
  projectId: string;
  statuses: TaskStatus[];
  onOpenTask: (id: string) => void;
  onCreate?: () => void;
}

export function BacklogList({ projectId, statuses, onOpenTask, onCreate }: BacklogListProps) {
  const { can } = useAuth();
  const canEdit = can('tasks.update');
  const q = useTasks({ projectId, status: statuses.join(','), parentId: 'none', sort: '-priority', page: 1, pageSize: LIMIT });
  const update = useQuickUpdateTask();

  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data)
    return (
      <div className="space-y-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );

  const moveTo = (t: TaskDto, status: TaskStatus) =>
    update.mutate(
      { id: t.id, status },
      {
        onSuccess: () => toast.success(`${t.key} moved to ${STATUS_LABEL[status]}`),
        onError: (e) => toast.error("Couldn't move the task", { description: apiErrorMessage(e) }),
      },
    );

  const items = [...q.data.items];
  if (items.length === 0)
    return (
      <Card>
        <EmptyState
          icon={Inbox}
          title="The backlog is empty"
          description="Capture ideas, bugs and requests here, then pull them into To do when the team is ready."
          action={
            onCreate && (
              <Button onClick={onCreate}>
                <Plus /> Add to backlog
              </Button>
            )
          }
        />
      </Card>
    );

  return (
    <div className="space-y-5">
      {q.data.total > LIMIT && <p className="text-xs text-muted-foreground">Showing the {LIMIT} highest-priority items of {q.data.total}.</p>}
      {statuses.map((status) => {
        const group = items.filter((t) => t.status === status).sort(sortBacklog);
        const points = group.reduce((s, t) => s + (t.storyPoints ?? 0), 0);
        return (
          <section key={status} aria-label={STATUS_LABEL[status]}>
            <header className="mb-2 flex items-center gap-2">
              <span aria-hidden className={cn('size-2 rounded-full', STATUS_ACCENT[status])} />
              <h3 className="text-sm font-semibold">{STATUS_LABEL[status]}</h3>
              <span className="text-xs text-muted-foreground">
                {pluralize(group.length, 'item')} · {points} story points
              </span>
            </header>
            {group.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">Nothing here.</p>
            ) : (
              <Card className="divide-y overflow-hidden p-0">
                {group.map((t) => (
                  <div key={t.id} className="flex items-center gap-3 px-3 py-2.5 hover:bg-accent/40">
                    <TaskTypeIcon type={t.type} />
                    <button type="button" onClick={() => onOpenTask(t.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:underline">
                      <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{t.key}</span>
                      <span className="truncate text-sm font-medium">{t.title}</span>
                    </button>
                    <span className="hidden items-center gap-3 sm:flex">
                      {t.dueDate && <DueDate date={t.dueDate} overdue={t.overdue} className="text-xs" />}
                      <PriorityIcon priority={t.priority} />
                      <span className="w-6 text-right text-xs tabular-nums text-muted-foreground" title="Story points">
                        {t.storyPoints ?? '–'}
                      </span>
                      <AssigneeAvatar member={t.assignee} size="xs" />
                    </span>
                    {canEdit && (
                      <span className="flex shrink-0 gap-1">
                        {status === 'BACKLOG' && (
                          <Button size="sm" variant="outline" onClick={() => moveTo(t, 'TODO')} disabled={update.isPending}>
                            Move to To do <ArrowRight />
                          </Button>
                        )}
                        {status === 'TODO' && (
                          <>
                            <Button size="icon-sm" variant="ghost" aria-label={`Move ${t.key} back to backlog`} title="Back to backlog" onClick={() => moveTo(t, 'BACKLOG')} disabled={update.isPending}>
                              <Undo2 />
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => moveTo(t, 'IN_PROGRESS')} disabled={update.isPending}>
                              Start <ArrowRight />
                            </Button>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                ))}
              </Card>
            )}
          </section>
        );
      })}
    </div>
  );
}
