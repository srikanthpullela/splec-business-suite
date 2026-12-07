import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowRight,
  CalendarDays,
  CheckCheck,
  FolderKanban,
  Gauge,
  ListTodo,
  Plus,
  Target,
  Timer,
} from 'lucide-react';
import type { SprintDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { cn, formatDate, pluralize } from '@/lib/utils';
import { useProjectOptions } from '@/features/projects/api';
import { TaskDrawer, useTaskDrawer } from '@/features/tasks/components/TaskDrawer';
import { useAgileTaskSync, useSprintBurndown, useSprints, useVelocity } from './api';
import { CHART, LegendDot, MiniBurndown, VelocityChart } from './components/charts';
import { PlanningBoard } from './components/PlanningBoard';
import { CompleteSprintDialog, SprintFormDialog } from './components/SprintDialogs';
import {
  Metric,
  ProgressBar,
  ProjectSelect,
  SprintStatusBadge,
  daysLeftLabel,
  formatRange,
  useProjectParam,
} from './components/shared';

const TABS = ['planning', 'reports'] as const;
type Tab = (typeof TABS)[number];

export default function SprintsPage() {
  const { can } = useAuth();
  const canManage = can('sprints.manage');
  const projects = useProjectOptions();
  const { projectId, setProjectId, project } = useProjectParam(projects.data);
  const [sp, setSp] = useSearchParams();
  const drawer = useTaskDrawer();
  const [creating, setCreating] = useState(false);
  useAgileTaskSync();

  const tab: Tab = (TABS as readonly string[]).includes(sp.get('tab') ?? '')
    ? (sp.get('tab') as Tab)
    : 'planning';
  const setTab = (t: string) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (t === 'planning') n.delete('tab');
        else n.set('tab', t);
        return n;
      },
      { replace: true },
    );

  // ⌘K quick-create: /sprints?new=1
  useEffect(() => {
    if (sp.get('new') !== '1' || !projectId) return;
    if (canManage) setCreating(true);
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('new');
        return n;
      },
      { replace: true },
    );
  }, [sp, setSp, canManage, projectId]);

  const active = useSprints({ projectId, status: 'ACTIVE', pageSize: 1 }, !!projectId);
  const velocity = useVelocity(projectId || undefined, 6);
  const activeSprint = active.data?.items[0] ?? null;

  return (
    <>
      <PageHeader
        title="Sprints"
        description="Plan time-boxed iterations, track the burndown and learn your team's velocity."
        actions={
          canManage &&
          projectId && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New sprint
            </Button>
          )
        }
      />
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <ProjectSelect
          projects={projects.data}
          value={projectId}
          onChange={setProjectId}
          loading={projects.isLoading}
        />
        {project && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <Link to={`/backlog?project=${project.id}`} className="hover:text-foreground hover:underline">
              Backlog
            </Link>
            <Link to={`/projects/${project.id}?tab=board`} className="hover:text-foreground hover:underline">
              Project board
            </Link>
            <Link to={`/releases?projectId=${project.id}`} className="hover:text-foreground hover:underline">
              Releases
            </Link>
          </div>
        )}
      </div>

      {projects.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : projects.error && !projects.data ? (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      ) : !projects.data?.length ? (
        <Card>
          <EmptyState
            icon={FolderKanban}
            title="No projects yet"
            description="Sprints belong to a project. Create a project and build its backlog first."
            action={
              can('projects.create') && (
                <Button asChild>
                  <Link to="/projects?new=1">
                    <Plus /> New project
                  </Link>
                </Button>
              )
            }
          />
        </Card>
      ) : projectId ? (
        <div className="space-y-6">
          <ActiveSprintCard
            sprint={activeSprint}
            loading={active.isLoading}
            error={active.error}
            onRetry={() => void active.refetch()}
            canManage={canManage}
          />
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList aria-label="Sprint views">
              <TabsTrigger value="planning">
                <ListTodo /> Planning
              </TabsTrigger>
              <TabsTrigger value="reports">
                <Gauge /> Velocity & history
              </TabsTrigger>
            </TabsList>
            <TabsContent value="planning">
              <PlanningBoard
                key={projectId}
                projectId={projectId}
                canManage={canManage}
                activeSprint={activeSprint}
                averageVelocity={velocity.data?.average ?? null}
                onOpenTask={drawer.open}
                onCreateSprint={() => setCreating(true)}
              />
            </TabsContent>
            <TabsContent value="reports">
              <Reports projectId={projectId} />
            </TabsContent>
          </Tabs>
        </div>
      ) : null}

      {projectId && <SprintFormDialog open={creating} onOpenChange={setCreating} projectId={projectId} />}
      <TaskDrawer />
    </>
  );
}

function ActiveSprintCard({
  sprint,
  loading,
  error,
  onRetry,
  canManage,
}: {
  sprint: SprintDto | null;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  canManage: boolean;
}) {
  const burndown = useSprintBurndown(sprint?.id, !!sprint);
  const [completing, setCompleting] = useState(false);
  if (loading) return <Skeleton className="h-40 w-full rounded-xl" />;
  if (error && !sprint) return <ErrorState error={error} onRetry={onRetry} compact />;
  if (!sprint)
    return (
      <Card className="border-dashed">
        <div className="flex items-center gap-4 px-5 py-4">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Timer className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium">No active sprint</p>
            <p className="text-sm text-muted-foreground">
              Plan the next sprint below and start it when the team is ready.
            </p>
          </div>
        </div>
      </Card>
    );

  const { totalTasks, doneTasks, totalPoints, donePoints } = sprint.stats;
  const progress = totalPoints
    ? (donePoints / totalPoints) * 100
    : totalTasks
      ? (doneTasks / totalTasks) * 100
      : 0;
  const daysLeft = daysLeftLabel(sprint.daysLeft);
  const overdue = (sprint.daysLeft ?? 0) < 0;
  const scopeChange = totalPoints - (sprint.committedPoints ?? totalPoints);
  const days = burndown.data?.days ?? [];
  return (
    <Card>
      <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/sprints/${sprint.id}`}
                  className="text-lg font-semibold tracking-tight hover:underline"
                >
                  {sprint.name}
                </Link>
                <SprintStatusBadge status={sprint.status} />
              </div>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="size-3.5" />
                  {formatRange(sprint.startDate, sprint.endDate)}
                </span>
                {daysLeft && (
                  <span className={cn(overdue && 'font-medium text-destructive')}>{daysLeft}</span>
                )}
              </p>
              {sprint.goal && (
                <p className="flex items-start gap-1.5 text-sm">
                  <Target className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-label="Goal" />
                  <span className="line-clamp-2">{sprint.goal}</span>
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              <Button asChild variant="outline" size="sm">
                <Link to={`/sprints/${sprint.id}`}>
                  Open board <ArrowRight />
                </Link>
              </Button>
              {canManage && (
                <Button size="sm" onClick={() => setCompleting(true)}>
                  <CheckCheck /> Complete
                </Button>
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {donePoints} of {totalPoints} points done
              </span>
              <span className="tabular-nums">{Math.round(progress)}%</span>
            </div>
            <ProgressBar
              value={progress}
              tone={progress >= 100 ? 'success' : 'primary'}
              label={`${sprint.name} progress`}
            />
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Metric label="Committed" value={`${sprint.committedPoints ?? 0} pts`} />
            <Metric label="Done" value={`${donePoints} pts`} hint={`${doneTasks}/${totalTasks} tasks`} />
            <Metric
              label="Remaining"
              value={`${Math.max(0, totalPoints - donePoints)} pts`}
              hint={pluralize(totalTasks - doneTasks, 'open task')}
            />
            <Metric
              label="Scope change"
              value={`${scopeChange > 0 ? '+' : ''}${scopeChange} pts`}
              hint="since start"
            />
          </div>
        </div>
        <div className="min-w-0 rounded-lg border bg-subtle/50 p-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs font-medium">Burndown</span>
            <span className="flex gap-3">
              <LegendDot color={CHART.remaining} label="Remaining" />
              <LegendDot color={CHART.ideal} label="Ideal" dashed />
            </span>
          </div>
          {burndown.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : days.length > 1 ? (
            <MiniBurndown days={days} height={96} />
          ) : (
            <p className="py-8 text-center text-xs text-muted-foreground">
              The burndown fills in as the sprint runs.
            </p>
          )}
        </div>
      </div>
      <CompleteSprintDialog sprint={sprint} open={completing} onOpenChange={setCompleting} />
    </Card>
  );
}

function Reports({ projectId }: { projectId: string }) {
  const velocity = useVelocity(projectId, 6);
  const history = useVelocity(projectId, 24);
  const rows = [...(history.data?.sprints ?? [])].reverse();
  const v = velocity.data;
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Velocity</CardTitle>
          <CardDescription>
            Committed vs completed story points of the last {v?.sprints.length || 6} completed sprints.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {velocity.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : velocity.error && !v ? (
            <ErrorState error={velocity.error} onRetry={() => void velocity.refetch()} compact />
          ) : !v?.sprints.length ? (
            <EmptyState
              compact
              icon={Gauge}
              title="No completed sprints yet"
              description="Velocity is measured once the team completes its first sprint."
            />
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                <LegendDot color={CHART.committed} label="Committed" />
                <LegendDot color={CHART.completed} label="Completed" />
                <LegendDot color={CHART.average} label="Average" dashed />
                <span className="ml-auto text-sm">
                  Average velocity <b className="tabular-nums">{v.average ?? '—'} pts</b>
                  {v.averageCommitted !== null && (
                    <span className="text-muted-foreground"> · {v.averageCommitted} committed</span>
                  )}
                </span>
              </div>
              <VelocityChart sprints={v.sprints} average={v.average} />
            </>
          )}
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Completed sprints</CardTitle>
          <CardDescription>Commitment and delivery per sprint, newest first.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            label="Completed sprints"
            data={rows}
            loading={history.isLoading}
            error={history.error}
            onRetry={() => void history.refetch()}
            getRowId={(s) => s.id}
            skeletonRows={4}
            emptyState={<EmptyState compact icon={CheckCheck} title="Nothing completed yet" />}
            columns={[
              {
                id: 'name',
                header: 'Sprint',
                cell: (s) => (
                  <span className="flex min-w-0 flex-col">
                    <Link to={`/sprints/${s.id}`} className="truncate font-medium hover:underline">
                      {s.name}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {s.completedAt
                        ? `Completed ${formatDate(s.completedAt)}`
                        : formatRange(s.startDate, s.endDate)}
                    </span>
                  </span>
                ),
              },
              {
                id: 'committed',
                header: 'Committed',
                align: 'right',
                cell: (s) => <span className="tabular-nums">{s.committedPoints}</span>,
              },
              {
                id: 'completed',
                header: 'Done',
                align: 'right',
                cell: (s) => <span className="tabular-nums">{s.completedPoints}</span>,
              },
              {
                id: 'ratio',
                header: '%',
                align: 'right',
                hideOnMobile: true,
                cell: (s) => (
                  <span
                    className={cn(
                      'tabular-nums',
                      s.committedPoints && s.completedPoints / s.committedPoints < 0.7
                        ? 'text-warning'
                        : 'text-muted-foreground',
                    )}
                  >
                    {s.committedPoints
                      ? `${Math.round((s.completedPoints / s.committedPoints) * 100)}%`
                      : '—'}
                  </span>
                ),
              },
            ]}
          />
        </CardContent>
      </Card>
    </div>
  );
}
