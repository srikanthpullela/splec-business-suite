import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { CalendarClock, CheckCircle2, Circle, CircleDot, LifeBuoy, ListChecks, MessageSquare, Milestone as MilestoneIcon } from 'lucide-react';
import type { PortalMilestoneDto, PortalTaskDto } from '@splec/shared';
import { isApiError } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePortalProject } from '../api';
import { ActivityList } from '../components/ActivityList';
import { Fact, PortalPageHeader, PortalStatusBadge, ProgressBar } from '../components/primitives';
import { usePortalTaskDrawer } from '../components/TaskDrawer';
import { TASK_TYPE_LABELS, usePortalTitle } from '../lib';

type Filter = 'all' | 'open' | 'done';

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = usePortalProject(id);
  const p = q.data;
  usePortalTitle(p?.name ?? 'Project');

  if (q.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-72 w-full rounded-xl lg:col-span-2" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </div>
    );
  }
  if (q.error || !p) {
    return (
      <Card>
        {isApiError(q.error) && q.error.status === 404 ? (
          <EmptyState
            title="This project isn’t available"
            description="It may no longer be shared with you. Head back to your projects to see what’s current."
            action={
              <Button asChild variant="outline">
                <Link to="/portal/projects">All projects</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        )}
      </Card>
    );
  }

  return (
    <>
      <PortalPageHeader
        back={{ to: '/portal/projects', label: 'All projects' }}
        title={p.name}
        meta={<PortalStatusBadge status={p.status} />}
        description={[p.code, p.managerName ? `Your contact: ${p.managerName}` : null].filter(Boolean).join(' · ')}
        actions={
          <Button asChild variant="outline">
            <Link to={`/portal/support?new=1&project=${p.id}`}>
              <LifeBuoy /> Raise a request
            </Link>
          </Button>
        }
      />

      <Card className="mb-6">
        <CardContent className="grid gap-6 pt-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:items-center">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">Overall progress</span>
              <span className="text-3xl font-semibold tabular-nums">{p.progress}%</span>
            </div>
            <ProgressBar value={p.progress} label="Overall progress" />
          </div>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Fact label="Started">{p.startDate ? formatDate(p.startDate) : 'TBD'}</Fact>
            <Fact label="Target date">{p.dueDate ? formatDate(p.dueDate) : 'TBD'}</Fact>
            <Fact label="Milestones">{p.milestoneCounts.total ? `${p.milestoneCounts.completed} of ${p.milestoneCounts.total}` : '—'}</Fact>
            <Fact label="Deliverables">{p.deliverableCounts.total ? `${p.deliverableCounts.done} of ${p.deliverableCounts.total}` : '—'}</Fact>
          </dl>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Deliverables tasks={p.deliverables} milestones={p.milestones} />
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Milestones</CardTitle>
            </CardHeader>
            <CardContent>
              {p.milestones.length === 0 ? (
                <p className="text-sm text-muted-foreground">No milestones have been planned yet.</p>
              ) : (
                <MilestoneTimeline milestones={p.milestones} />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Recent activity</CardTitle>
            </CardHeader>
            <CardContent>{p.activity.length === 0 ? <p className="text-sm text-muted-foreground">No updates yet.</p> : <ActivityList items={p.activity} />}</CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function Deliverables({ tasks, milestones }: { tasks: PortalTaskDto[]; milestones: PortalMilestoneDto[] }) {
  const [filter, setFilter] = useState<Filter>('all');
  const drawer = usePortalTaskDrawer();
  const msName = useMemo(() => new Map(milestones.map((m) => [m.id, m.name])), [milestones]);
  const shown = tasks.filter((t) => (filter === 'all' ? true : filter === 'done' ? t.status === 'DONE' : t.status !== 'DONE'));
  const openCount = tasks.filter((t) => t.status !== 'DONE').length;

  return (
    <Card>
      <CardHeader className="gap-3">
        <div className="space-y-1">
          <CardTitle>Deliverables</CardTitle>
          <CardDescription>The work items we’re tracking with you. Open one to see its status and discuss it with the team.</CardDescription>
        </div>
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList variant="pill">
            <TabsTrigger value="all">All {tasks.length}</TabsTrigger>
            <TabsTrigger value="open">Open {openCount}</TabsTrigger>
            <TabsTrigger value="done">Done {tasks.length - openCount}</TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <EmptyState
            icon={ListChecks}
            title={tasks.length === 0 ? 'No deliverables shared yet' : 'Nothing here'}
            description={tasks.length === 0 ? 'The team will share deliverables here as the project takes shape.' : 'Try another filter.'}
            compact
          />
        ) : (
          <ul className="divide-y rounded-lg border">
            {shown.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => drawer.open(t.id)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50"
                >
                  {t.status === 'DONE' ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                  ) : t.status === 'TODO' ? (
                    <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <CircleDot className="mt-0.5 size-4 shrink-0 text-primary" />
                  )}
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className={cn('block text-sm font-medium', t.status === 'DONE' && 'text-muted-foreground')}>{t.title}</span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-mono">{t.key}</span>
                      <span>{TASK_TYPE_LABELS[t.type]}</span>
                      {t.milestoneId && msName.get(t.milestoneId) && (
                        <span className="inline-flex items-center gap-1">
                          <MilestoneIcon className="size-3" /> {msName.get(t.milestoneId)}
                        </span>
                      )}
                      {t.dueDate && t.status !== 'DONE' && (
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock className="size-3" /> {formatDate(t.dueDate)}
                        </span>
                      )}
                      {t.assigneeName && <span>· {t.assigneeName}</span>}
                      {t.commentCount > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="size-3" /> {t.commentCount}
                        </span>
                      )}
                    </span>
                  </span>
                  <PortalStatusBadge status={t.status} className="hidden shrink-0 sm:inline-flex" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function MilestoneTimeline({ milestones }: { milestones: PortalMilestoneDto[] }) {
  return (
    <ol className="relative space-y-5 border-l pl-5">
      {milestones.map((m) => {
        const done = m.status === 'COMPLETED';
        return (
          <li key={m.id} className="relative">
            <span
              aria-hidden
              className={cn(
                'absolute -left-[27px] top-0.5 flex size-3.5 items-center justify-center rounded-full border-2 border-card',
                done ? 'bg-success' : m.overdue ? 'bg-destructive' : m.status === 'IN_PROGRESS' ? 'bg-primary' : 'bg-muted-foreground/40',
              )}
            />
            <div className="flex items-start justify-between gap-2">
              <p className={cn('text-sm font-medium', done && 'text-muted-foreground')}>{m.name}</p>
              {done ? (
                <Badge variant="success">Done</Badge>
              ) : m.overdue ? (
                <Badge variant="danger">Overdue</Badge>
              ) : m.status === 'IN_PROGRESS' ? (
                <Badge variant="default">In progress</Badge>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {done && m.completedAt ? `Completed ${formatDate(m.completedAt)}` : m.dueDate ? `Due ${formatDate(m.dueDate)}` : 'Date to be confirmed'}
              {m.deliverables.total > 0 && ` · ${m.deliverables.done}/${m.deliverables.total} deliverables`}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
