import { forwardRef, useEffect, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { TASK_STATUSES, type BoardDto, type TaskDto, type TaskStatus } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { useCreateTask, useMoveTask, useTaskBoard, type TaskFilters } from '../api';
import { AssigneeAvatar, DueDate, PriorityIcon, STATUS_ACCENT, STATUS_LABEL, TaskTypeIcon } from './meta';

type Columns = Record<TaskStatus, TaskDto[]>;
const COL_PREFIX = 'col:';

function toColumns(board: BoardDto): Columns {
  const out = Object.fromEntries(TASK_STATUSES.map((s) => [s, [] as TaskDto[]])) as Columns;
  for (const c of board.columns) out[c.status] = c.tasks;
  return out;
}

export interface TaskBoardProps {
  filters: TaskFilters;
  /** Enables per-column quick-add into this project. */
  projectId?: string;
  onOpenTask: (id: string) => void;
}

/** Kanban board with drag & drop between/within status columns (optimistic). */
export function TaskBoard({ filters, projectId, onOpenTask }: TaskBoardProps) {
  const { can } = useAuth();
  const canMove = can('tasks.update');
  const board = useTaskBoard(filters);
  const move = useMoveTask();
  const [columns, setColumns] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const start = useRef<{ status: TaskStatus; index: number } | null>(null);

  useEffect(() => {
    if (board.data && !activeId) setColumns(toColumns(board.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.data]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );

  const visibleStatuses = useMemo(() => (board.data ? board.data.columns.map((c) => c.status) : [...TASK_STATUSES]), [board.data]);
  const totals = useMemo(() => Object.fromEntries((board.data?.columns ?? []).map((c) => [c.status, c.total])) as Partial<Record<TaskStatus, number>>, [board.data]);

  if (board.error && !board.data) return <ErrorState error={board.error} onRetry={() => void board.refetch()} />;
  if (!columns) return <BoardSkeleton />;

  const findContainer = (id: string): TaskStatus | null => {
    if (id.startsWith(COL_PREFIX)) return id.slice(COL_PREFIX.length) as TaskStatus;
    return (Object.keys(columns) as TaskStatus[]).find((s) => columns[s].some((t) => t.id === id)) ?? null;
  };
  const activeTask = activeId ? Object.values(columns).flat().find((t) => t.id === activeId) : undefined;

  const onDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    const status = findContainer(id);
    if (!status) return;
    start.current = { status, index: columns[status].findIndex((t) => t.id === id) };
    setActiveId(id);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const from = findContainer(String(active.id));
    const to = findContainer(String(over.id));
    if (!from || !to || from === to) return;
    setColumns((prev) => {
      if (!prev) return prev;
      const task = prev[from].find((t) => t.id === active.id);
      if (!task) return prev;
      const target = prev[to];
      const overIndex = target.findIndex((t) => t.id === over.id);
      const index = overIndex >= 0 ? overIndex : target.length;
      return {
        ...prev,
        [from]: prev[from].filter((t) => t.id !== active.id),
        [to]: [...target.slice(0, index), { ...task, status: to }, ...target.slice(index)],
      };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    setActiveId(null);
    const origin = start.current;
    start.current = null;
    if (!over || !origin) {
      if (board.data) setColumns(toColumns(board.data));
      return;
    }
    const status = findContainer(id);
    if (!status) return;
    let list = columns[status];
    const from = list.findIndex((t) => t.id === id);
    const overIndex = list.findIndex((t) => t.id === over.id);
    if (overIndex >= 0 && overIndex !== from) list = arrayMove(list, from, overIndex);
    const index = list.findIndex((t) => t.id === id);
    if (status === origin.status && index === origin.index) return;

    const next = { ...columns, [status]: list.map((t) => (t.id === id ? { ...t, status } : t)) };
    setColumns(next);
    move.mutate(
      { id, status, afterId: list[index - 1]?.id ?? null, beforeId: list[index + 1]?.id ?? null },
      {
        onSuccess: (task) => {
          if (status !== origin.status) toast.success(`${task.key} moved to ${STATUS_LABEL[status]}`);
        },
        onError: (e) => {
          toast.error("Couldn't move the task", { description: apiErrorMessage(e) });
          if (board.data) setColumns(toColumns(board.data));
        },
      },
    );
  };

  return (
    <div className="space-y-3">
      {board.data?.truncated && (
        <Alert variant="info" title="Large board">
          Some columns show only the first 300 tasks. Use filters or the list view to find older items.
        </Alert>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setActiveId(null);
          if (board.data) setColumns(toColumns(board.data));
        }}
      >
        <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-3" role="list" aria-label="Task board">
          {visibleStatuses.map((status) => (
            <BoardColumn
              key={status}
              status={status}
              tasks={columns[status]}
              total={Math.max(totals[status] ?? 0, columns[status].length)}
              projectId={projectId}
              canMove={canMove}
              onOpenTask={onOpenTask}
            />
          ))}
        </div>
        <DragOverlay dropAnimation={null}>{activeTask ? <TaskCardView task={activeTask} className="rotate-1 shadow-lg ring-2 ring-primary/40" /> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}

function BoardColumn({
  status,
  tasks,
  total,
  projectId,
  canMove,
  onOpenTask,
}: {
  status: TaskStatus;
  tasks: TaskDto[];
  total: number;
  projectId?: string;
  canMove: boolean;
  onOpenTask: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${COL_PREFIX}${status}`, disabled: !canMove });
  const points = tasks.reduce((s, t) => s + (t.storyPoints ?? 0), 0);
  return (
    <section role="listitem" aria-label={`${STATUS_LABEL[status]} column`} className={cn('flex w-72 shrink-0 flex-col rounded-xl border bg-subtle/70 transition-colors', isOver && 'border-primary/50 bg-primary-soft/40')}>
      <header className="flex items-center gap-2 px-3 pb-2 pt-3">
        <span aria-hidden className={cn('size-2 rounded-full', STATUS_ACCENT[status])} />
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{STATUS_LABEL[status]}</h3>
        <Badge variant="neutral" className="ml-auto tabular-nums">
          {total}
        </Badge>
        {points > 0 && (
          <span className="text-[11px] tabular-nums text-muted-foreground" title="Story points in column">
            {points} pts
          </span>
        )}
      </header>
      <SortableContext id={status} items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className="flex min-h-24 flex-1 flex-col gap-2 px-2 pb-2">
          {tasks.map((t) => (
            <SortableTaskCard key={t.id} task={t} disabled={!canMove} onOpen={() => onOpenTask(t.id)} />
          ))}
          {tasks.length === 0 && <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">Drop tasks here</p>}
        </div>
      </SortableContext>
      {projectId && <QuickAdd projectId={projectId} status={status} />}
    </section>
  );
}

function SortableTaskCard({ task, disabled, onOpen }: { task: TaskDto; disabled: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && !isDragging) {
      e.preventDefault();
      onOpen();
      return;
    }
    listeners?.onKeyDown?.(e);
  };
  return (
    <TaskCardView
      ref={setNodeRef}
      task={task}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && 'opacity-40')}
      {...attributes}
      {...listeners}
      aria-roledescription="Draggable task"
      aria-label={`${task.key}: ${task.title}. Press Enter to open${disabled ? '' : ', Space to move'}.`}
      onKeyDown={onKeyDown}
      onClick={onOpen}
    />
  );
}

export const TaskCardView = forwardRef<HTMLDivElement, { task: TaskDto } & HTMLAttributes<HTMLDivElement>>(({ task, className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'group cursor-pointer select-none rounded-lg border bg-card p-3 text-left shadow-xs outline-none transition-shadow hover:border-primary/30 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring',
      className,
    )}
    {...props}
  >
    <p className="line-clamp-3 text-sm font-medium leading-snug">{task.title}</p>
    {task.labels.length > 0 && (
      <div className="mt-2 flex flex-wrap gap-1">
        {task.labels.slice(0, 3).map((l) => (
          <Badge key={l} variant="outline" className="text-[10px]">
            {l}
          </Badge>
        ))}
      </div>
    )}
    <div className="mt-2.5 flex items-center gap-2 text-xs">
      <TaskTypeIcon type={task.type} />
      <span className={cn('font-mono text-[11px] text-muted-foreground', task.status === 'DONE' && 'line-through')}>{task.key}</span>
      <span className="ml-auto flex items-center gap-2">
        {task.dueDate && <DueDate date={task.dueDate} overdue={task.overdue} done={task.status === 'DONE'} className="text-[11px]" />}
        {task.storyPoints !== null && (
          <span className="rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground" title="Story points">
            {task.storyPoints}
          </span>
        )}
        <PriorityIcon priority={task.priority} />
        <AssigneeAvatar member={task.assignee} size="xs" />
      </span>
    </div>
  </div>
));
TaskCardView.displayName = 'TaskCardView';

function QuickAdd({ projectId, status }: { projectId: string; status: TaskStatus }) {
  const { can } = useAuth();
  const create = useCreateTask();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  if (!can('tasks.create')) return null;
  if (!open)
    return (
      <Button variant="ghost" size="sm" className="mx-2 mb-2 justify-start text-muted-foreground" onClick={() => setOpen(true)}>
        <Plus /> Add task
      </Button>
    );
  const submit = () => {
    const t = title.trim();
    if (!t) return setOpen(false);
    create.mutate(
      { projectId, title: t, status, type: 'TASK', priority: 'MEDIUM', labels: [] },
      {
        onSuccess: (task) => {
          toast.success(`${task.key} created`);
          setTitle('');
        },
        onError: (e) => toast.error("Couldn't create the task", { description: apiErrorMessage(e) }),
      },
    );
  };
  return (
    <div className="px-2 pb-2">
      <Input
        autoFocus
        value={title}
        placeholder="Task title — Enter to add, Esc to close"
        aria-label={`New task in ${STATUS_LABEL[status]}`}
        disabled={create.isPending}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
          if (e.key === 'Escape') {
            setTitle('');
            setOpen(false);
          }
        }}
        onBlur={() => !title.trim() && setOpen(false)}
      />
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden" aria-busy="true" aria-label="Loading board">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="w-72 shrink-0 space-y-2 rounded-xl border bg-subtle/70 p-3">
          <Skeleton className="h-4 w-24" />
          {Array.from({ length: 3 - (i % 2) }).map((__, j) => (
            <Skeleton key={j} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      ))}
    </div>
  );
}
