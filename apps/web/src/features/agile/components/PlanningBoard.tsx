import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  ArrowRight,
  Ellipsis,
  GripVertical,
  Inbox,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import { PLANNABLE_TASK_STATUSES, type AgileTaskDto, type SprintDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useDebouncedValue } from '@/lib/hooks';
import { cn, pluralize } from '@/lib/utils';
import {
  AssigneeAvatar,
  PRIORITY_META,
  PriorityIcon,
  TaskStatusBadge,
  TaskTypeIcon,
} from '@/features/tasks/components/meta';
import {
  useAddSprintTasks,
  useDeleteSprint,
  useRemoveSprintTask,
  useSprint,
  useSprintBacklog,
  useSprints,
} from '../api';
import { SprintFormDialog, StartSprintDialog } from './SprintDialogs';
import { Points, ProgressBar, formatRange } from './shared';

const BACKLOG = 'backlog';
const SPRINT_PREFIX = 'sprint:';
type Pending = Map<string, { task: AgileTaskDto; to: string }>;

const byPriority = (a: AgileTaskDto, b: AgileTaskDto) =>
  PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank || a.number - b.number;

/** Applies in-flight moves so dragged tasks land immediately (server data replaces them once refetched). */
function withPending(list: AgileTaskDto[], container: string, pending: Pending): AgileTaskDto[] {
  const present = new Set(list.map((t) => t.id));
  const kept = list.filter((t) => !pending.has(t.id) || pending.get(t.id)!.to === container);
  const arriving = [...pending.values()]
    .filter((p) => p.to === container && !present.has(p.task.id))
    .map((p) => p.task);
  return [...kept, ...arriving];
}

/** Prefer the droppable under the pointer; fall back to overlap (keyboard dragging). */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

export interface PlanningBoardProps {
  projectId: string;
  canManage: boolean;
  activeSprint: SprintDto | null;
  averageVelocity: number | null;
  onOpenTask: (id: string) => void;
  onCreateSprint: () => void;
}

/**
 * Sprint planning: the project backlog (left) and planned sprints (right). Tasks move by drag & drop or
 * with the per-row "Add to sprint" / "Back to backlog" buttons (keyboard accessible).
 */
export function PlanningBoard({
  projectId,
  canManage,
  activeSprint,
  averageVelocity,
  onOpenTask,
  onCreateSprint,
}: PlanningBoardProps) {
  const [search, setSearch] = useState('');
  const [includeStarted, setIncludeStarted] = useState(false);
  const q = useDebouncedValue(search.trim(), 250);
  const backlog = useSprintBacklog({
    projectId,
    status: includeStarted ? PLANNABLE_TASK_STATUSES.join(',') : 'BACKLOG,TODO',
    q: q || undefined,
    limit: 200,
  });
  const planned = useSprints({ projectId, status: 'PLANNED', sort: 'createdAt', pageSize: 50 });
  const add = useAddSprintTasks();
  const remove = useRemoveSprintTask();
  const [pending, setPending] = useState<Pending>(new Map());
  const [dragging, setDragging] = useState<AgileTaskDto | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const sprints = planned.data?.items ?? [];
  const targets = useMemo(
    () => [...sprints, ...(activeSprint ? [activeSprint] : [])],
    [sprints, activeSprint],
  );

  const moveTask = async (task: AgileTaskDto, from: string, to: string) => {
    if (from === to) return;
    setPending((p) => new Map(p).set(task.id, { task, to }));
    const target = targets.find((s) => s.id === to);
    try {
      if (to === BACKLOG) {
        await remove.mutateAsync({ sprintId: from, taskId: task.id });
        toast.success(`${task.key} moved back to the backlog`);
      } else {
        await add.mutateAsync({ sprintId: to, taskIds: [task.id] });
        toast.success(`${task.key} added to ${target?.name ?? 'the sprint'}`);
      }
    } catch (e) {
      toast.error("Couldn't move the task", { description: apiErrorMessage(e) });
    } finally {
      setPending((p) => {
        const n = new Map(p);
        n.delete(task.id);
        return n;
      });
    }
  };

  const onDragStart = ({ active }: DragStartEvent) =>
    setDragging((active.data.current as { task: AgileTaskDto } | undefined)?.task ?? null);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const data = active.data.current as { task: AgileTaskDto; from: string } | undefined;
    if (!over || !data) return;
    const overId = String(over.id);
    const to =
      overId === BACKLOG
        ? BACKLOG
        : overId.startsWith(SPRINT_PREFIX)
          ? overId.slice(SPRINT_PREFIX.length)
          : null;
    if (to) void moveTask(data.task, data.from, to);
  };

  const backlogItems = withPending(backlog.data?.items ?? [], BACKLOG, pending)
    .filter((t) => includeStarted || t.status === 'BACKLOG' || t.status === 'TODO' || pending.has(t.id))
    .sort(byPriority);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <BacklogPanel
          items={backlogItems}
          total={backlog.data?.total}
          loading={backlog.isLoading}
          error={backlog.error}
          onRetry={() => void backlog.refetch()}
          search={search}
          onSearch={setSearch}
          includeStarted={includeStarted}
          onIncludeStarted={setIncludeStarted}
        >
          {backlogItems.map((t) => (
            <PlanningRow key={t.id} task={t} from={BACKLOG} canManage={canManage} onOpenTask={onOpenTask}>
              {canManage && (
                <AddToSprint
                  task={t}
                  sprints={sprints}
                  activeSprint={activeSprint}
                  onMove={(to) => void moveTask(t, BACKLOG, to)}
                />
              )}
            </PlanningRow>
          ))}
        </BacklogPanel>

        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Planned sprints</h2>
            {canManage && (
              <Button size="sm" variant="outline" onClick={onCreateSprint}>
                <Plus /> New sprint
              </Button>
            )}
          </div>
          {planned.error && !planned.data ? (
            <ErrorState error={planned.error} onRetry={() => void planned.refetch()} compact />
          ) : planned.isLoading ? (
            <Skeleton className="h-48 w-full rounded-xl" />
          ) : sprints.length === 0 ? (
            <Card className="border-dashed">
              <EmptyState
                compact
                title="No planned sprints"
                description={
                  canManage
                    ? 'Create a sprint, then drag work from the backlog into it.'
                    : 'Your project managers haven’t planned the next sprint yet.'
                }
                action={
                  canManage && (
                    <Button size="sm" onClick={onCreateSprint}>
                      <Plus /> New sprint
                    </Button>
                  )
                }
              />
            </Card>
          ) : (
            sprints.map((s) => (
              <PlannedSprintCard
                key={s.id}
                sprint={s}
                pending={pending}
                canManage={canManage}
                activeSprint={activeSprint}
                averageVelocity={averageVelocity}
                onOpenTask={onOpenTask}
                onRemove={(task) => void moveTask(task, s.id, BACKLOG)}
              />
            ))
          )}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging ? (
          <RowView task={dragging} className="rotate-1 bg-card shadow-lg ring-2 ring-primary/40" />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function BacklogPanel({
  items,
  total,
  loading,
  error,
  onRetry,
  search,
  onSearch,
  includeStarted,
  onIncludeStarted,
  children,
}: {
  items: AgileTaskDto[];
  total: number | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  search: string;
  onSearch: (q: string) => void;
  includeStarted: boolean;
  onIncludeStarted: (v: boolean) => void;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: BACKLOG });
  const points = items.reduce((n, t) => n + (t.storyPoints ?? 0), 0);
  return (
    <section aria-label="Backlog" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Backlog</h2>
        <span className="text-xs text-muted-foreground">
          {pluralize(items.length, 'item')} · {points} pts
        </span>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          leading={<Search />}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search backlog"
          aria-label="Search backlog"
          className="sm:flex-1"
        />
        <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={includeStarted} onCheckedChange={(c) => onIncludeStarted(c === true)} />
          Include work in progress
        </label>
      </div>
      <div
        ref={setNodeRef}
        className={cn(
          'rounded-xl border bg-card transition-colors',
          isOver && 'border-primary/50 bg-primary-soft/30',
        )}
      >
        {error && !items.length ? (
          <ErrorState error={error} onRetry={onRetry} compact />
        ) : loading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            compact
            icon={Inbox}
            title={search ? 'No matching backlog items' : 'The backlog is clear'}
            description={search ? undefined : 'Everything open is already planned into a sprint.'}
          />
        ) : (
          <ul className="divide-y">{children}</ul>
        )}
      </div>
      {total !== undefined && total > items.length && !search && (
        <p className="text-xs text-muted-foreground">
          Showing the {items.length} highest-priority items of {total}. Search to find the rest.
        </p>
      )}
    </section>
  );
}

function PlannedSprintCard({
  sprint,
  pending,
  canManage,
  activeSprint,
  averageVelocity,
  onOpenTask,
  onRemove,
}: {
  sprint: SprintDto;
  pending: Pending;
  canManage: boolean;
  activeSprint: SprintDto | null;
  averageVelocity: number | null;
  onOpenTask: (id: string) => void;
  onRemove: (task: AgileTaskDto) => void;
}) {
  const detail = useSprint(sprint.id);
  const del = useDeleteSprint();
  const { setNodeRef, isOver } = useDroppable({ id: `${SPRINT_PREFIX}${sprint.id}`, disabled: !canManage });
  const [editing, setEditing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const tasks = withPending(detail.data?.columns.flatMap((c) => c.tasks) ?? [], sprint.id, pending).sort(
    byPriority,
  );
  const points = tasks.reduce((n, t) => n + (t.storyPoints ?? 0), 0);
  const hidden = detail.data?.hiddenTaskCount ?? 0;
  const totalPoints = hidden ? (detail.data?.stats.totalPoints ?? points) : points;
  const capacity = averageVelocity && averageVelocity > 0 ? averageVelocity : null;
  const load = capacity ? (totalPoints / capacity) * 100 : 0;
  const backlogCount = detail.data?.columns.find((c) => c.status === 'BACKLOG')?.tasks.length ?? 0;

  return (
    <section ref={setNodeRef} aria-label={`${sprint.name} (planned)`}>
      <Card
        className={cn(
          'overflow-hidden p-0 transition-colors',
          isOver && 'border-primary/50 ring-2 ring-primary/20',
        )}
      >
        <div className="space-y-3 border-b bg-subtle/50 px-4 py-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <Link to={`/sprints/${sprint.id}`} className="font-semibold hover:underline">
                {sprint.name}
              </Link>
              <p className="text-xs text-muted-foreground">
                {formatRange(sprint.startDate, sprint.endDate)} · {pluralize(tasks.length + hidden, 'task')}
              </p>
              {sprint.goal && (
                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{sprint.goal}</p>
              )}
            </div>
            {canManage && (
              <div className="flex shrink-0 items-center gap-1">
                <Tooltip
                  content={
                    activeSprint
                      ? `Complete ${activeSprint.name} first`
                      : tasks.length + hidden === 0
                        ? 'Add tasks before starting'
                        : undefined
                  }
                >
                  <span>
                    <Button
                      size="sm"
                      onClick={() => setStarting(true)}
                      disabled={!!activeSprint || tasks.length + hidden === 0}
                    >
                      <Play /> Start
                    </Button>
                  </span>
                </Tooltip>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${sprint.name}`}>
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setEditing(true)}>
                      <Pencil /> Edit sprint
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link to={`/sprints/${sprint.id}`}>
                        <ArrowRight /> Open sprint
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => setDeleting(true)}>
                      <Trash2 /> Delete sprint
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium tabular-nums">{totalPoints} pts planned</span>
              <span className={cn('text-muted-foreground', load > 100 && 'font-medium text-warning')}>
                {capacity
                  ? load > 100
                    ? `${Math.round(totalPoints - capacity)} pts over average velocity (${capacity})`
                    : `Average velocity ${capacity} pts`
                  : 'No velocity history yet'}
              </span>
            </div>
            {capacity !== null && (
              <ProgressBar
                value={load}
                tone={load > 115 ? 'danger' : load > 100 ? 'warning' : 'primary'}
                label={`${sprint.name} capacity`}
              />
            )}
          </div>
        </div>
        {detail.error && !detail.data ? (
          <ErrorState error={detail.error} onRetry={() => void detail.refetch()} compact />
        ) : !detail.data ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : tasks.length === 0 ? (
          <p className="m-3 rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            {canManage ? 'Drag tasks here or use “Add to sprint” in the backlog.' : 'No tasks planned yet.'}
          </p>
        ) : (
          <ul className="divide-y">
            {tasks.map((t) => (
              <PlanningRow key={t.id} task={t} from={sprint.id} canManage={canManage} onOpenTask={onOpenTask}>
                {canManage && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Move ${t.key} back to the backlog`}
                    title="Back to backlog"
                    onClick={() => onRemove(t)}
                  >
                    <Undo2 />
                  </Button>
                )}
              </PlanningRow>
            ))}
          </ul>
        )}
        {hidden > 0 && (
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            {pluralize(hidden, 'task')} you can’t see are also planned.
          </p>
        )}

        <SprintFormDialog open={editing} onOpenChange={setEditing} sprint={sprint} />
        <StartSprintDialog
          open={starting}
          onOpenChange={setStarting}
          sprint={detail.data ?? sprint}
          backlogCount={backlogCount}
          averageVelocity={averageVelocity}
        />
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          destructive
          title={`Delete ${sprint.name}?`}
          description={
            tasks.length + hidden
              ? `Its ${pluralize(tasks.length + hidden, 'task')} will return to the backlog.`
              : 'This planned sprint has no tasks.'
          }
          confirmLabel="Delete sprint"
          onConfirm={() =>
            del.mutateAsync(sprint.id).then(
              () => toast.success(`${sprint.name} deleted`),
              (e) => {
                toast.error("Couldn't delete the sprint", { description: apiErrorMessage(e) });
                throw e;
              },
            )
          }
        />
      </Card>
    </section>
  );
}

function AddToSprint({
  task,
  sprints,
  activeSprint,
  onMove,
}: {
  task: AgileTaskDto;
  sprints: SprintDto[];
  activeSprint: SprintDto | null;
  onMove: (sprintId: string) => void;
}) {
  if (!sprints.length && !activeSprint) return null;
  if (sprints.length === 1 && !activeSprint) {
    const only = sprints[0]!;
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => onMove(only.id)}
        aria-label={`Add ${task.key} to ${only.name}`}
      >
        <ArrowRight /> <span className="hidden xl:inline">{only.name}</span>
        <span className="xl:hidden">Add</span>
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" aria-label={`Add ${task.key} to a sprint`}>
          <ArrowRight /> Add to sprint
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Add {task.key} to</DropdownMenuLabel>
        {sprints.map((s) => (
          <DropdownMenuItem key={s.id} onSelect={() => onMove(s.id)}>
            {s.name}
            <span className="ml-auto pl-3 text-xs tabular-nums text-muted-foreground">
              {s.stats.totalPoints} pts
            </span>
          </DropdownMenuItem>
        ))}
        {activeSprint && (
          <>
            {sprints.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => onMove(activeSprint.id)}>
              {activeSprint.name}
              <span className="ml-auto pl-3 text-xs text-muted-foreground">active · changes scope</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PlanningRow({
  task,
  from,
  canManage,
  onOpenTask,
  children,
}: {
  task: AgileTaskDto;
  from: string;
  canManage: boolean;
  onOpenTask: (id: string) => void;
  children?: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `task:${task.id}`,
    data: { task, from },
    disabled: !canManage,
  });
  return (
    <li ref={setNodeRef} className={cn(isDragging && 'opacity-40')}>
      <RowView
        task={task}
        handle={
          canManage ? (
            <button
              type="button"
              className="-ml-1 cursor-grab touch-none rounded p-1 text-muted-foreground/60 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
              aria-label={`Drag ${task.key}`}
              {...attributes}
              {...listeners}
            >
              <GripVertical className="size-4" />
            </button>
          ) : null
        }
        onOpen={() => onOpenTask(task.id)}
        actions={children}
      />
    </li>
  );
}

function RowView({
  task,
  handle,
  actions,
  onOpen,
  className,
}: {
  task: AgileTaskDto;
  handle?: ReactNode;
  actions?: ReactNode;
  onOpen?: () => void;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-2.5 px-3 py-2 hover:bg-accent/40', className)}>
      {handle}
      <TaskTypeIcon type={task.type} />
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:underline"
      >
        <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{task.key}</span>
        <span className="truncate text-sm font-medium">{task.title}</span>
      </button>
      {task.status !== 'BACKLOG' && task.status !== 'TODO' && (
        <span className="hidden md:inline-flex">
          <TaskStatusBadge status={task.status} />
        </span>
      )}
      <PriorityIcon priority={task.priority} />
      <Points value={task.storyPoints} />
      <span className="hidden sm:inline-flex">
        <AssigneeAvatar member={task.assignee} size="xs" />
      </span>
      {actions && <span className="flex shrink-0 items-center gap-1">{actions}</span>}
    </div>
  );
}
