import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { toast } from 'sonner';
import type { AgileTaskDto, SprintColumnDto, TaskStatus } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useMoveTask } from '@/features/tasks/api';
import { TaskCardView } from '@/features/tasks/components/TaskBoard';
import { STATUS_ACCENT, STATUS_LABEL } from '@/features/tasks/components/meta';

type Columns = Record<string, AgileTaskDto[]>;
const COL_PREFIX = 'col:';

function toColumns(columns: SprintColumnDto[]): Columns {
  return Object.fromEntries(columns.map((c) => [c.status, c.tasks]));
}

/**
 * Sprint board: the sprint's tasks by status. Dragging between columns (or reordering) calls the regular
 * task move endpoint, so the project board stays in sync. Read-only when `canMove` is false.
 */
export function SprintBoard({
  columns: source,
  canMove,
  onOpenTask,
}: {
  columns: SprintColumnDto[];
  canMove: boolean;
  onOpenTask: (id: string) => void;
}) {
  const move = useMoveTask();
  const [columns, setColumns] = useState<Columns>(() => toColumns(source));
  const [activeId, setActiveId] = useState<string | null>(null);
  const start = useRef<{ status: TaskStatus; index: number } | null>(null);

  useEffect(() => {
    if (!activeId && !move.isPending) setColumns(toColumns(source));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  );

  // The backlog column only matters while it still holds tasks (sprint not started yet).
  const statuses = useMemo(
    () => source.map((c) => c.status).filter((s) => s !== 'BACKLOG' || (columns[s]?.length ?? 0) > 0),
    [source, columns],
  );

  const findContainer = (id: string): TaskStatus | null => {
    if (id.startsWith(COL_PREFIX)) return id.slice(COL_PREFIX.length) as TaskStatus;
    return (Object.keys(columns) as TaskStatus[]).find((s) => columns[s]!.some((t) => t.id === id)) ?? null;
  };
  const activeTask = activeId
    ? Object.values(columns)
        .flat()
        .find((t) => t.id === activeId)
    : undefined;
  const reset = () => setColumns(toColumns(source));

  const onDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    const status = findContainer(id);
    if (!status) return;
    start.current = { status, index: columns[status]!.findIndex((t) => t.id === id) };
    setActiveId(id);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const from = findContainer(String(active.id));
    const to = findContainer(String(over.id));
    if (!from || !to || from === to) return;
    setColumns((prev) => {
      const task = prev[from]?.find((t) => t.id === active.id);
      if (!task) return prev;
      const target = prev[to] ?? [];
      const overIndex = target.findIndex((t) => t.id === over.id);
      const index = overIndex >= 0 ? overIndex : target.length;
      return {
        ...prev,
        [from]: prev[from]!.filter((t) => t.id !== active.id),
        [to]: [...target.slice(0, index), { ...task, status: to }, ...target.slice(index)],
      };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    setActiveId(null);
    const origin = start.current;
    start.current = null;
    if (!over || !origin) return reset();
    const status = findContainer(id);
    if (!status) return;
    let list = columns[status]!;
    const from = list.findIndex((t) => t.id === id);
    const overIndex = list.findIndex((t) => t.id === over.id);
    if (overIndex >= 0 && overIndex !== from) list = arrayMove(list, from, overIndex);
    const index = list.findIndex((t) => t.id === id);
    if (status === origin.status && index === origin.index) return;
    setColumns({ ...columns, [status]: list.map((t) => (t.id === id ? { ...t, status } : t)) });
    move.mutate(
      { id, status, afterId: list[index - 1]?.id ?? null, beforeId: list[index + 1]?.id ?? null },
      {
        onSuccess: (task) => {
          if (status !== origin.status) toast.success(`${task.key} moved to ${STATUS_LABEL[status]}`);
        },
        onError: (e) => {
          toast.error("Couldn't move the task", { description: apiErrorMessage(e) });
          reset();
        },
      },
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        reset();
      }}
    >
      <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-3" role="list" aria-label="Sprint board">
        {statuses.map((status) => (
          <Column
            key={status}
            status={status}
            tasks={columns[status] ?? []}
            canMove={canMove}
            onOpenTask={onOpenTask}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {activeTask ? (
          <TaskCardView task={activeTask} className="rotate-1 shadow-lg ring-2 ring-primary/40" />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({
  status,
  tasks,
  canMove,
  onOpenTask,
}: {
  status: TaskStatus;
  tasks: AgileTaskDto[];
  canMove: boolean;
  onOpenTask: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${COL_PREFIX}${status}`, disabled: !canMove });
  const points = tasks.reduce((s, t) => s + (t.storyPoints ?? 0), 0);
  return (
    <section
      role="listitem"
      aria-label={`${STATUS_LABEL[status]} column`}
      className={cn(
        'flex w-72 shrink-0 flex-col rounded-xl border bg-subtle/70 transition-colors',
        isOver && 'border-primary/50 bg-primary-soft/40',
      )}
    >
      <header className="flex items-center gap-2 px-3 pb-2 pt-3">
        <span aria-hidden className={cn('size-2 rounded-full', STATUS_ACCENT[status])} />
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {STATUS_LABEL[status]}
        </h3>
        <Badge variant="neutral" className="ml-auto tabular-nums">
          {tasks.length}
        </Badge>
        <span className="text-[11px] tabular-nums text-muted-foreground" title="Story points in column">
          {points} pts
        </span>
      </header>
      <SortableContext id={status} items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className="flex min-h-24 flex-1 flex-col gap-2 px-2 pb-2">
          {tasks.map((t) => (
            <Card key={t.id} task={t} disabled={!canMove} onOpen={() => onOpenTask(t.id)} />
          ))}
          {tasks.length === 0 && (
            <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
              {canMove ? 'Drop tasks here' : 'No tasks'}
            </p>
          )}
        </div>
      </SortableContext>
    </section>
  );
}

function Card({ task, disabled, onOpen }: { task: AgileTaskDto; disabled: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled,
  });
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
