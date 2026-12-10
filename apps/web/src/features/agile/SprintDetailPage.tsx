import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  CalendarDays,
  CheckCheck,
  Ellipsis,
  Info,
  Pencil,
  Play,
  Plus,
  Target,
  Trash2,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { AgileTaskDto, SprintDetailDto } from '@splec/shared';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatDateTime, pluralize } from '@/lib/utils';
import { TaskDrawer, useTaskDrawer } from '@/features/tasks/components/TaskDrawer';
import { TaskFormDialog } from '@/features/tasks/components/TaskFormDialog';
import { MemberCell, TaskStatusBadge, TaskTypeIcon } from '@/features/tasks/components/meta';
import {
  useAgileTaskSync,
  useDeleteSprint,
  useRemoveSprintTask,
  useSprint,
  useSprintBurndown,
  useVelocity,
} from './api';
import { BurndownChart, BurnupChart, CHART, LegendDot } from './components/charts';
import { SprintBoard } from './components/SprintBoard';
import { CompleteSprintDialog, SprintFormDialog, StartSprintDialog } from './components/SprintDialogs';
import { AddSprintTasksDialog } from './components/TaskPicker';
import { Points, SprintStatusBadge, daysLeftLabel, formatRange } from './components/shared';

const TABS = ['board', 'burndown', 'scope'] as const;
type Tab = (typeof TABS)[number];

export default function SprintDetailPage() {
  const { id = '' } = useParams();
  const q = useSprint(id);
  useBreadcrumb(q.data?.name);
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
        title="Sprint not found"
        description="It may have been deleted, or it belongs to a project you're not a member of."
        action={
          <Button asChild variant="outline">
            <Link to="/sprints">
              <ArrowLeft /> Back to sprints
            </Link>
          </Button>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} />
    );
  return <SprintDetail sprint={q.data} />;
}

function SprintDetail({ sprint }: { sprint: SprintDetailDto }) {
  const { can } = useAuth();
  const canManage = can('sprints.manage');
  const canMoveTasks = can('tasks.update') && sprint.status !== 'COMPLETED';
  const navigate = useNavigate();
  const drawer = useTaskDrawer();
  const [sp, setSp] = useSearchParams();
  const velocity = useVelocity(sprint.projectId, 6);
  const del = useDeleteSprint();
  const [dialog, setDialog] = useState<'edit' | 'start' | 'complete' | 'delete' | 'add' | 'create' | null>(null);
  const close = (o: boolean) => !o && setDialog(null);

  const tab: Tab = (TABS as readonly string[]).includes(sp.get('tab') ?? '')
    ? (sp.get('tab') as Tab)
    : 'board';
  const setTab = (t: string) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (t === 'board') n.delete('tab');
        else n.set('tab', t);
        return n;
      },
      { replace: true },
    );

  const { totalTasks, doneTasks, totalPoints, donePoints, unestimatedTasks } = sprint.stats;
  const committed = sprint.committedPoints;
  const daysLeft = daysLeftLabel(sprint.daysLeft);
  const backlogCount = sprint.columns.find((c) => c.status === 'BACKLOG')?.tasks.length ?? 0;
  const tasks = sprint.columns.flatMap((c) => c.tasks);

  return (
    <>
      <PageHeader
        title={sprint.name}
        meta={
          <>
            <Link
              to={`/projects/${sprint.project.id}`}
              className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {sprint.project.code}
            </Link>
            <SprintStatusBadge status={sprint.status} />
          </>
        }
        description={
          <span className="flex flex-col gap-1">
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="size-3.5" />
                {formatRange(sprint.startDate, sprint.endDate)}
              </span>
              {daysLeft && (
                <span className={cn((sprint.daysLeft ?? 0) < 0 && 'font-medium text-destructive')}>
                  {daysLeft}
                </span>
              )}
              {sprint.completedAt && <span>Completed {formatDateTime(sprint.completedAt)}</span>}
            </span>
            {sprint.goal ? (
              <span className="inline-flex items-start gap-1.5 text-foreground">
                <Target className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-label="Goal" />
                {sprint.goal}
              </span>
            ) : (
              <span>No sprint goal set.</span>
            )}
          </span>
        }
        actions={
          canManage && (
            <>
              {sprint.status === 'PLANNED' && (
                <Button
                  onClick={() => setDialog('start')}
                  disabled={totalTasks === 0}
                  title={totalTasks === 0 ? 'Add tasks before starting' : undefined}
                >
                  <Play /> Start sprint
                </Button>
              )}
              {sprint.status === 'ACTIVE' && (
                <Button onClick={() => setDialog('complete')}>
                  <CheckCheck /> Complete sprint
                </Button>
              )}
              {sprint.status !== 'COMPLETED' && (
                <Button variant="outline" onClick={() => setDialog('add')}>
                  <Plus /> Add tasks
                </Button>
              )}
              {sprint.status !== 'COMPLETED' && can('tasks.create') && (
                <Button variant="outline" onClick={() => setDialog('create')}>
                  <Plus /> Create task
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More sprint actions">
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDialog('edit')}>
                    <Pencil /> Edit sprint
                  </DropdownMenuItem>
                  {sprint.status === 'PLANNED' && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => setDialog('delete')}>
                        <Trash2 /> Delete sprint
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
        <StatCard
          label="Committed"
          value={committed !== null ? `${committed} pts` : '—'}
          hint={committed !== null ? 'at sprint start' : 'set when the sprint starts'}
        />
        <StatCard
          label="Completed"
          value={`${donePoints} pts`}
          hint={`${doneTasks} of ${pluralize(totalTasks, 'task')} done`}
        />
        <StatCard
          label="Remaining"
          value={`${Math.max(0, totalPoints - donePoints)} pts`}
          hint={
            unestimatedTasks ? `${pluralize(unestimatedTasks, 'task')} unestimated` : 'all tasks estimated'
          }
        />
        {sprint.summary ? (
          <StatCard
            label="Carried over"
            value={pluralize(sprint.summary.carriedOver, 'task')}
            hint={`${sprint.summary.carriedOverPoints} pts moved on completion`}
          />
        ) : (
          <StatCard
            label="Scope"
            value={`${totalPoints} pts`}
            hint={
              committed !== null
                ? `${totalPoints - committed >= 0 ? '+' : ''}${totalPoints - committed} pts since start`
                : pluralize(totalTasks, 'task')
            }
          />
        )}
      </div>

      {sprint.hiddenTaskCount > 0 && (
        <Alert variant="info" className="mb-4">
          {pluralize(sprint.hiddenTaskCount, 'task')} in this sprint{' '}
          {sprint.hiddenTaskCount === 1 ? 'is' : 'are'} assigned to others and hidden from your view. Totals
          include all tasks.
        </Alert>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Sprint sections">
          <TabsTrigger value="board">Board</TabsTrigger>
          <TabsTrigger value="burndown">Burndown</TabsTrigger>
          <TabsTrigger value="scope">Scope ({tasks.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="board">
          {totalTasks === 0 ? (
            <Card>
              <EmptyState
                title="No tasks in this sprint"
                description={
                  canManage
                    ? 'Add work from the backlog to plan this sprint.'
                    : 'Tasks will appear here once the sprint is planned.'
                }
                action={
                  canManage &&
                  sprint.status !== 'COMPLETED' && (
                    <Button onClick={() => setDialog('add')}>
                      <Plus /> Add tasks
                    </Button>
                  )
                }
              />
            </Card>
          ) : (
            <SprintBoard
              key={sprint.id}
              columns={sprint.columns}
              canMove={canMoveTasks}
              onOpenTask={drawer.open}
            />
          )}
        </TabsContent>
        <TabsContent value="burndown">
          <BurndownTab sprint={sprint} />
        </TabsContent>
        <TabsContent value="scope">
          <ScopeTab
            sprint={sprint}
            tasks={tasks}
            canManage={canManage}
            onOpenTask={drawer.open}
            onAdd={() => setDialog('add')}
          />
        </TabsContent>
      </Tabs>

      <SprintFormDialog open={dialog === 'edit'} onOpenChange={close} sprint={sprint} />
      {sprint.status === 'PLANNED' && (
        <StartSprintDialog
          open={dialog === 'start'}
          onOpenChange={close}
          sprint={sprint}
          backlogCount={backlogCount}
          averageVelocity={velocity.data?.average ?? null}
        />
      )}
      {sprint.status === 'ACTIVE' && (
        <CompleteSprintDialog open={dialog === 'complete'} onOpenChange={close} sprint={sprint} />
      )}
      {sprint.status !== 'COMPLETED' && (
        <AddSprintTasksDialog open={dialog === 'add'} onOpenChange={close} sprint={sprint} />
      )}
      {sprint.status !== 'COMPLETED' && (
        <TaskFormDialog open={dialog === 'create'} onOpenChange={close} projectId={sprint.projectId} sprintId={sprint.id} lockProject />
      )}
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={close}
        destructive
        title={`Delete ${sprint.name}?`}
        description={
          totalTasks
            ? `Its ${pluralize(totalTasks, 'task')} will return to the backlog.`
            : 'This planned sprint has no tasks.'
        }
        confirmLabel="Delete sprint"
        onConfirm={() =>
          del.mutateAsync(sprint.id).then(
            () => {
              toast.success(`${sprint.name} deleted`);
              navigate(`/sprints?projectId=${sprint.projectId}`);
            },
            (e) => {
              toast.error("Couldn't delete the sprint", { description: apiErrorMessage(e) });
              throw e;
            },
          )
        }
      />
      <TaskDrawer />
    </>
  );
}

function BurndownTab({ sprint }: { sprint: SprintDetailDto }) {
  const q = useSprintBurndown(sprint.id);
  if (sprint.status === 'PLANNED')
    return (
      <Card>
        <EmptyState
          icon={Info}
          title="The burndown starts with the sprint"
          description="Once the sprint is started, remaining story points are tracked day by day against the ideal line."
        />
      </Card>
    );
  if (q.isLoading) return <Skeleton className="h-80 w-full" />;
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const b = q.data;
  return (
    <div className="space-y-5">
      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Burndown</CardTitle>
            <CardDescription>
              Remaining story points at the end of each day vs the ideal pace from{' '}
              {b.committedPoints ?? b.scopePoints} committed points.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1">
              <LegendDot color={CHART.remaining} label={`Remaining (${b.remainingPoints} pts)`} />
              <LegendDot color={CHART.ideal} label="Ideal" dashed />
            </div>
            <BurndownChart days={b.days} markToday={b.status === 'ACTIVE'} />
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Burnup</CardTitle>
            <CardDescription>Completed story points vs total scope.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1">
              <LegendDot color={CHART.completed} label={`Completed (${b.completedPoints} pts)`} />
              <LegendDot color={CHART.scope} label={`Scope (${b.scopePoints} pts)`} />
            </div>
            <BurnupChart days={b.days} />
          </CardContent>
        </Card>
      </div>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        Days are calendar days in {b.timezone}. Scope reflects the tasks currently in the sprint
        {b.status === 'COMPLETED' ? ' plus those carried over when it was completed' : ''}, using today&apos;s
        estimates — tasks added mid-sprint count from day one and removed tasks are not shown (scope history
        isn&apos;t recorded yet).
      </p>
    </div>
  );
}

function ScopeTab({
  sprint,
  tasks,
  canManage,
  onOpenTask,
  onAdd,
}: {
  sprint: SprintDetailDto;
  tasks: AgileTaskDto[];
  canManage: boolean;
  onOpenTask: (id: string) => void;
  onAdd: () => void;
}) {
  const remove = useRemoveSprintTask();
  const editable = canManage && sprint.status !== 'COMPLETED';
  const [removing, setRemoving] = useState<string | null>(null);
  const takeOut = (t: AgileTaskDto) => {
    setRemoving(t.id);
    remove.mutate(
      { sprintId: sprint.id, taskId: t.id },
      {
        onSuccess: () => toast.success(`${t.key} moved back to the backlog`),
        onError: (e) => toast.error("Couldn't remove the task", { description: apiErrorMessage(e) }),
        onSettled: () => setRemoving(null),
      },
    );
  };
  const rows = [...tasks].sort((a, b) => a.number - b.number);
  return (
    <div className="space-y-3">
      {sprint.summary && (
        <Alert
          variant="success"
          title={`Completed: ${sprint.summary.completedPoints} of ${sprint.summary.committedPoints} committed points`}
        >
          {pluralize(sprint.summary.completedTasks, 'task')} done
          {sprint.summary.carriedOver
            ? ` · ${pluralize(sprint.summary.carriedOver, 'unfinished task')} (${sprint.summary.carriedOverPoints} pts) carried over`
            : ' · nothing carried over'}
          .
        </Alert>
      )}
      <DataTable
        label={`Tasks in ${sprint.name}`}
        data={rows}
        getRowId={(t) => t.id}
        onRowClick={(t) => onOpenTask(t.id)}
        rowClassName={(t) => (t.status === 'DONE' ? 'text-muted-foreground' : undefined)}
        emptyState={
          <EmptyState
            compact
            title="No tasks in this sprint"
            action={
              editable && (
                <Button size="sm" onClick={onAdd}>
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
                <span
                  className={cn(
                    'whitespace-nowrap font-mono text-xs text-muted-foreground',
                    t.status === 'DONE' && 'line-through',
                  )}
                >
                  {t.key}
                </span>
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
          { id: 'points', header: 'Points', align: 'right', cell: (t) => <Points value={t.storyPoints} /> },
          ...(editable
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
                      aria-label={`Move ${t.key} back to the backlog`}
                      title="Back to backlog"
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
    </div>
  );
}
