import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ArrowLeft,
  CalendarDays,
  Ellipsis,
  FileText,
  Pencil,
  Plus,
  Rocket,
  Trash2,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { AgileTaskDto, ReleaseDetailDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatDate, formatDateTime, pluralize } from '@/lib/utils';
import { TaskDrawer, useTaskDrawer } from '@/features/tasks/components/TaskDrawer';
import { MemberCell, TaskStatusBadge, TaskTypeIcon } from '@/features/tasks/components/meta';
import { useAgileTaskSync, useDeleteRelease, useRelease, useRemoveReleaseTask } from './api';
import { Markdownish } from './components/Markdownish';
import { EditReleaseDialog, ReleaseActionDialog } from './components/ReleaseDialogs';
import { AddReleaseTasksDialog } from './components/TaskPicker';
import { Points, ProgressBar, ReleaseStatusBadge } from './components/shared';

export default function ReleaseDetailPage() {
  const { id = '' } = useParams();
  const q = useRelease(id);
  useBreadcrumb(q.data ? `${q.data.name}${q.data.version ? ` ${q.data.version}` : ''}` : undefined);
  useAgileTaskSync();

  if (q.isLoading)
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <div className="grid gap-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  if (!q.data)
    return isApiError(q.error) && q.error.status === 404 ? (
      <EmptyState
        title="Release not found"
        description="It may have been deleted, or it belongs to a project you're not a member of."
        action={
          <Button asChild variant="outline">
            <Link to="/releases">
              <ArrowLeft /> Back to releases
            </Link>
          </Button>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} />
    );
  return <ReleaseDetail release={q.data} />;
}

function ReleaseDetail({ release }: { release: ReleaseDetailDto }) {
  const { can } = useAuth();
  const canManage = can('releases.manage');
  const navigate = useNavigate();
  const drawer = useTaskDrawer();
  const del = useDeleteRelease();
  const remove = useRemoveReleaseTask(release.id);
  const [dialog, setDialog] = useState<'edit' | 'release' | 'delete' | 'add' | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const close = (o: boolean) => !o && setDialog(null);

  const isOpen = release.status === 'PLANNED' || release.status === 'IN_PROGRESS';
  const released = release.status === 'RELEASED';
  const { totalTasks, doneTasks, totalPoints, donePoints, progress } = release.stats;
  const openCount = totalTasks - doneTasks;

  const takeOut = (t: AgileTaskDto) => {
    setRemoving(t.id);
    remove.mutate(t.id, {
      onSuccess: () => toast.success(`${t.key} removed from ${release.name}`),
      onError: (e) => toast.error("Couldn't remove the task", { description: apiErrorMessage(e) }),
      onSettled: () => setRemoving(null),
    });
  };

  return (
    <>
      <PageHeader
        title={release.name}
        meta={
          <>
            {release.version && (
              <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground">
                {release.version}
              </span>
            )}
            <Link
              to={`/projects/${release.project.id}`}
              className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {release.project.code}
            </Link>
            <ReleaseStatusBadge status={release.status} />
          </>
        }
        description={release.description ?? `${release.project.name} release`}
        actions={
          canManage && (
            <>
              {isOpen && (
                <Button
                  onClick={() => setDialog('release')}
                  disabled={totalTasks === 0}
                  title={totalTasks === 0 ? 'Add tasks before releasing' : undefined}
                >
                  <Rocket /> Release
                </Button>
              )}
              {isOpen && (
                <Button variant="outline" onClick={() => setDialog('add')}>
                  <Plus /> Add tasks
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More release actions">
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDialog('edit')}>
                    <Pencil /> {released ? 'Edit description & notes' : 'Edit release'}
                  </DropdownMenuItem>
                  {!released && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => setDialog('delete')}>
                        <Trash2 /> Delete release
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="flex flex-col justify-between gap-3 p-4">
          <span className="text-[13px] font-medium text-muted-foreground">Progress</span>
          <div className="space-y-2">
            <span className="text-2xl font-semibold tabular-nums tracking-tight">{progress}%</span>
            <ProgressBar
              value={progress}
              tone={progress >= 100 ? 'success' : 'primary'}
              label="Release progress"
            />
          </div>
        </Card>
        <StatCard
          label="Tasks done"
          value={`${doneTasks}/${totalTasks}`}
          hint={
            openCount
              ? `${pluralize(openCount, 'open task')}`
              : totalTasks
                ? 'everything is done'
                : 'no tasks yet'
          }
        />
        <StatCard label="Story points" value={`${donePoints}/${totalPoints}`} hint="done / total" />
        {released ? (
          <StatCard
            label="Released"
            value={release.releasedAt ? formatDate(release.releasedAt) : '—'}
            hint={release.releasedAt ? formatDateTime(release.releasedAt) : undefined}
          />
        ) : (
          <StatCard
            label="Target date"
            value={release.targetDate ? formatDate(release.targetDate) : '—'}
            hint={
              release.overdue ? (
                <span className="font-medium text-destructive">Target date has passed</span>
              ) : release.targetDate ? (
                'planned ship date'
              ) : (
                'not scheduled'
              )
            }
          />
        )}
      </div>

      {release.status === 'CANCELLED' && (
        <Alert variant="info" className="mb-4" title="This release is cancelled">
          {canManage
            ? 'Set its status back to Planned to change its scope or release it.'
            : 'It will not ship.'}
        </Alert>
      )}
      {release.hiddenTaskCount > 0 && (
        <Alert variant="info" className="mb-4">
          {pluralize(release.hiddenTaskCount, 'task')} in this release{' '}
          {release.hiddenTaskCount === 1 ? 'is' : 'are'} assigned to others and hidden from your view. Totals
          include all tasks.
        </Alert>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-label="Tasks in this release" className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Tasks</h2>
            <span className="text-xs text-muted-foreground">{pluralize(release.tasks.length, 'task')}</span>
          </div>
          <DataTable
            label={`Tasks in ${release.name}`}
            data={release.tasks}
            getRowId={(t) => t.id}
            onRowClick={(t) => drawer.open(t.id)}
            rowClassName={(t) => (t.status === 'DONE' ? undefined : 'bg-warning/5')}
            emptyState={
              <EmptyState
                compact
                title="No tasks in this release"
                description={
                  isOpen
                    ? 'Add the stories, fixes and improvements that will ship in this version.'
                    : undefined
                }
                action={
                  canManage &&
                  isOpen && (
                    <Button size="sm" onClick={() => setDialog('add')}>
                      <Plus /> Add tasks
                    </Button>
                  )
                }
              />
            }
            columns={[
              {
                id: 'key',
                header: 'Key',
                className: 'w-28',
                cell: (t) => (
                  <span className="inline-flex items-center gap-2">
                    <TaskTypeIcon type={t.type} />
                    <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{t.key}</span>
                  </span>
                ),
              },
              {
                id: 'title',
                header: 'Title',
                cell: (t) => <span className="line-clamp-1 font-medium">{t.title}</span>,
              },
              { id: 'status', header: 'Status', cell: (t) => <TaskStatusBadge status={t.status} /> },
              {
                id: 'assignee',
                header: 'Assignee',
                hideOnMobile: true,
                cell: (t) => <MemberCell member={t.assignee} />,
              },
              {
                id: 'points',
                header: 'Pts',
                align: 'right',
                hideOnMobile: true,
                cell: (t) => <Points value={t.storyPoints} />,
              },
              ...(canManage && isOpen
                ? [
                    {
                      id: 'actions',
                      header: <span className="sr-only">Actions</span>,
                      align: 'right' as const,
                      className: 'w-12',
                      cell: (t: AgileTaskDto) => (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Remove ${t.key} from ${release.name}`}
                          title="Remove from release"
                          loading={removing === t.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            takeOut(t);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          {removing === t.id ? null : <Undo2 />}
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </section>

        <div className="min-w-0 space-y-5">
          {released && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="size-4 text-muted-foreground" /> Release notes
                </CardTitle>
                <CardDescription>
                  {release.releasedAt
                    ? `Published ${formatDateTime(release.releasedAt)}`
                    : 'Published with the release'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {release.notes ? (
                  <Markdownish source={release.notes} />
                ) : (
                  <p className="text-sm text-muted-foreground">This version was released without notes.</p>
                )}
              </CardContent>
            </Card>
          )}
          <Card className={cn(released && 'bg-subtle/40')}>
            <CardHeader>
              <CardTitle>{released ? 'Generated changelog' : 'Changelog preview'}</CardTitle>
              <CardDescription>
                {released
                  ? 'Completed tasks in this release, grouped by type.'
                  : 'Generated from the completed tasks — becomes the release notes unless you edit them when releasing.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {release.changelog ? (
                <Markdownish source={release.changelog} />
              ) : (
                <EmptyState
                  compact
                  icon={CalendarDays}
                  title="Nothing completed yet"
                  description="Done tasks in this release appear here grouped into features, improvements, bug fixes and support."
                />
              )}
              {!released && openCount > 0 && release.changelog && (
                <p className="mt-4 text-xs text-muted-foreground">
                  {pluralize(openCount, 'open task')} will be added once done.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <EditReleaseDialog release={release} open={dialog === 'edit'} onOpenChange={close} />
      {isOpen && <ReleaseActionDialog release={release} open={dialog === 'release'} onOpenChange={close} />}
      {isOpen && <AddReleaseTasksDialog release={release} open={dialog === 'add'} onOpenChange={close} />}
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={close}
        destructive
        title={`Delete ${release.name}?`}
        description={
          totalTasks
            ? `Its ${pluralize(totalTasks, 'task')} stay in the project and are simply unlinked from this release.`
            : 'This release has no tasks.'
        }
        confirmLabel="Delete release"
        onConfirm={() =>
          del.mutateAsync(release.id).then(
            () => {
              toast.success(`${release.name} deleted`);
              navigate(`/releases?projectId=${release.projectId}`);
            },
            (e) => {
              toast.error("Couldn't delete the release", { description: apiErrorMessage(e) });
              throw e;
            },
          )
        }
      />
      <TaskDrawer />
    </>
  );
}
