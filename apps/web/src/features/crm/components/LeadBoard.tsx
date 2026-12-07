import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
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
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CalendarClock, Plus } from 'lucide-react';
import type { LeadBoardDto, LeadBoardStageDto, LeadDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { cn, formatCompactCurrency, formatDate } from '@/lib/utils';
import { crmKeys, moveLeadRequest, type LeadFilters, type MoveLeadVars } from '../api';
import { LostReasonDialog } from './LostReasonDialog';
import { followUpState } from './shared';

type Columns = Record<string, LeadDto[]>;
type BoardMoveVars = MoveLeadVars & { layout: Columns };

function toColumns(board: LeadBoardDto | undefined): Columns {
  const out: Columns = {};
  for (const s of board?.stages ?? []) out[s.id] = s.leads;
  return out;
}

function findStage(columns: Columns, leadId: string): string | undefined {
  return Object.keys(columns).find((k) => columns[k].some((l) => l.id === leadId));
}

const STAGE_PREFIX = 'stage:';

export interface LeadBoardProps {
  board: LeadBoardDto | undefined;
  filters: LeadFilters;
  loading: boolean;
  /** When filters are active, columns are partial — dropped cards are appended instead of positioned. */
  filtered: boolean;
  canMove: boolean;
  canCreate: boolean;
  currency: string;
  onAddLead: (stageId: string) => void;
}

export function LeadBoard({ board, filters, loading, filtered, canMove, canCreate, currency, onAddLead }: LeadBoardProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [columns, setColumns] = useState<Columns>(() => toColumns(board));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pendingLost, setPendingLost] = useState<BoardMoveVars | null>(null);
  const dragOrigin = useRef<string | null>(null);

  useEffect(() => {
    if (!activeId && !pendingLost) setColumns(toColumns(board));
  }, [board, activeId, pendingLost]);

  const stageById = useMemo(() => new Map((board?.stages ?? []).map((s) => [s.id, s])), [board]);
  const leadById = useMemo(() => {
    const m = new Map<string, LeadDto>();
    for (const list of Object.values(columns)) for (const l of list) m.set(l.id, l);
    return m;
  }, [columns]);

  const key = crmKeys.board(filters);
  const move = useMutation({
    mutationFn: ({ layout: _layout, ...vars }: BoardMoveVars) => moveLeadRequest(vars),
    onError: (err) => {
      toast.error("Couldn't move lead", { description: apiErrorMessage(err) });
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: crmKeys.leads() }),
        qc.invalidateQueries({ queryKey: crmKeys.stages() }),
        qc.invalidateQueries({ queryKey: crmKeys.analytics() }),
      ]),
  });

  /** Optimistically applies the move to the cached board (synchronously, so the UI never flickers back), then calls the API. */
  const commit = (vars: BoardMoveVars) => {
    void qc.cancelQueries({ queryKey: key });
    const previous = qc.getQueryData<LeadBoardDto>(key);
    if (previous) qc.setQueryData<LeadBoardDto>(key, applyMove(previous, vars.layout, vars));
    return move.mutateAsync(vars, { onError: () => previous && qc.setQueryData(key, previous) }).catch(() => undefined);
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // Space picks up / drops a card; Enter is kept for opening the lead.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );

  const containerOf = (id: string): string | undefined => (id.startsWith(STAGE_PREFIX) ? id.slice(STAGE_PREFIX.length) : findStage(columns, id));

  const onDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    dragOrigin.current = findStage(columns, String(e.active.id)) ?? null;
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const from = containerOf(String(active.id));
    const to = containerOf(String(over.id));
    if (!from || !to || from === to) return;
    setColumns((prev) => {
      const lead = prev[from].find((l) => l.id === active.id);
      if (!lead) return prev;
      const target = prev[to].filter((l) => l.id !== lead.id);
      const overIndex = target.findIndex((l) => l.id === over.id);
      const index = overIndex >= 0 ? overIndex : target.length;
      target.splice(index, 0, lead);
      return { ...prev, [from]: prev[from].filter((l) => l.id !== lead.id), [to]: target };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    const origin = dragOrigin.current;
    setActiveId(null);
    dragOrigin.current = null;
    if (!over || !origin) {
      setColumns(toColumns(board));
      return;
    }
    const stageId = containerOf(id);
    const overStage = containerOf(String(over.id));
    if (!stageId || !overStage) return;
    let list = columns[stageId];
    // Same-column reorder (dnd-kit only reports the target; apply the shift ourselves).
    if (stageId === overStage && !String(over.id).startsWith(STAGE_PREFIX) && over.id !== active.id) {
      const oldIndex = list.findIndex((l) => l.id === id);
      const newIndex = list.findIndex((l) => l.id === over.id);
      list = [...list];
      const [moved] = list.splice(oldIndex, 1);
      list.splice(newIndex, 0, moved);
    }
    const layout = { ...columns, [stageId]: list };
    setColumns(layout);
    const index = list.findIndex((l) => l.id === id);
    if (stageId === origin && index === board?.stages.find((s) => s.id === origin)?.leads.findIndex((l) => l.id === id)) return;
    if (stageId === origin && filtered) {
      toast.info('Clear filters to reorder leads within a stage');
      setColumns(toColumns(board));
      return;
    }
    const vars: BoardMoveVars = { id, stageId, layout, ...(filtered ? {} : { position: index }) };
    const target = stageById.get(stageId);
    const source = stageById.get(origin);
    if (target?.type === 'LOST' && source?.type !== 'LOST') {
      setPendingLost(vars);
      return;
    }
    void commit(vars);
  };

  if (loading && !board) {
    return (
      <div className="flex gap-3 overflow-hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="w-72 shrink-0 space-y-2 rounded-xl border bg-subtle p-3">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
        ))}
      </div>
    );
  }

  const active = activeId ? leadById.get(activeId) : undefined;

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setActiveId(null);
          setColumns(toColumns(board));
        }}
      >
        <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-3" role="list" aria-label="Pipeline board">
          {(board?.stages ?? []).map((stage) => (
            <BoardColumn
              key={stage.id}
              stage={stage}
              leads={columns[stage.id] ?? []}
              currency={currency}
              canMove={canMove}
              canCreate={canCreate && stage.type === 'OPEN'}
              onAdd={() => onAddLead(stage.id)}
              onOpen={(lead) => navigate(`/crm/leads/${lead.id}`)}
            />
          ))}
        </div>
        <DragOverlay dropAnimation={null}>{active ? <LeadCard lead={active} currency={currency} overlay /> : null}</DragOverlay>
      </DndContext>
      <LostReasonDialog
        open={!!pendingLost}
        leadTitle={pendingLost ? leadById.get(pendingLost.id)?.title : undefined}
        onOpenChange={(o) => {
          if (!o) {
            setPendingLost(null);
            setColumns(toColumns(board));
          }
        }}
        onConfirm={async (reason) => {
          if (!pendingLost) return;
          const vars = { ...pendingLost, lostReason: reason };
          await commit(vars);
          setPendingLost(null);
        }}
      />
    </>
  );
}

/** Applies a move to the cached board using the locally re-arranged columns. */
function applyMove(prev: LeadBoardDto, columns: Columns, vars: MoveLeadVars): LeadBoardDto {
  const moved = prev.stages.flatMap((s) => s.leads).find((l) => l.id === vars.id);
  const from = prev.stages.find((s) => s.leads.some((l) => l.id === vars.id));
  const budget = Number(moved?.budget ?? 0) || 0;
  return {
    stages: prev.stages.map((s): LeadBoardStageDto => {
      const leads = (columns[s.id] ?? s.leads).map((l) =>
        l.id === vars.id ? { ...l, stageId: s.id, stage: { id: s.id, name: s.name, type: s.type, color: s.color } } : l,
      );
      if (!from || from.id === vars.stageId) return { ...s, leads };
      if (s.id === from.id) return { ...s, leads, leadCount: s.leadCount - 1, totalValue: (Number(s.totalValue) - budget).toFixed(2) };
      if (s.id === vars.stageId) return { ...s, leads, leadCount: s.leadCount + 1, totalValue: (Number(s.totalValue) + budget).toFixed(2) };
      return { ...s, leads };
    }),
  };
}

function BoardColumn({
  stage,
  leads,
  currency,
  canMove,
  canCreate,
  onAdd,
  onOpen,
}: {
  stage: LeadBoardStageDto;
  leads: LeadDto[];
  currency: string;
  canMove: boolean;
  canCreate: boolean;
  onAdd: () => void;
  onOpen: (lead: LeadDto) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${STAGE_PREFIX}${stage.id}`, disabled: !canMove });
  const color = stage.color ?? '#64748b';
  const hidden = stage.leadCount - leads.length;
  return (
    <section role="listitem" aria-label={stage.name} className="flex w-72 shrink-0 flex-col rounded-xl border bg-subtle">
      <header className="rounded-t-xl border-b bg-card px-3 py-2.5" style={{ boxShadow: `inset 0 3px 0 0 ${color}` }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
            <h3 className="truncate text-sm font-semibold">{stage.name}</h3>
            <span className="rounded-md bg-muted px-1.5 text-xs font-medium tabular-nums text-muted-foreground">{stage.leadCount}</span>
          </div>
          {canCreate && (
            <Button variant="ghost" size="icon-sm" className="size-7" aria-label={`Add lead to ${stage.name}`} onClick={onAdd}>
              <Plus />
            </Button>
          )}
        </div>
        <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{formatCompactCurrency(stage.totalValue, currency)}</p>
      </header>
      <SortableContext id={stage.id} items={leads.map((l) => l.id)} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className={cn('flex min-h-24 flex-1 flex-col gap-2 p-2 transition-colors', isOver && 'bg-primary-soft/30')}>
          {leads.map((lead) => (
            <SortableLead key={lead.id} lead={lead} currency={currency} disabled={!canMove} onOpen={() => onOpen(lead)} />
          ))}
          {leads.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">{canMove ? 'Drop leads here' : 'No leads'}</p>}
          {hidden > 0 && <p className="py-1 text-center text-xs text-muted-foreground">+{hidden} more — use the list view to see all</p>}
        </div>
      </SortableContext>
    </section>
  );
}

function SortableLead({ lead, currency, disabled, onOpen }: { lead: LeadDto; currency: string; disabled: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: lead.id, disabled });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(isDragging && 'opacity-40')}
      {...attributes}
      {...listeners}
      aria-roledescription={disabled ? undefined : 'Draggable lead'}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isDragging) onOpen();
        listeners?.onKeyDown?.(e);
      }}
    >
      <LeadCard lead={lead} currency={currency} />
    </div>
  );
}

export function LeadCard({ lead, currency, overlay }: { lead: LeadDto; currency: string; overlay?: boolean }) {
  const fu = followUpState(lead.followUpAt);
  return (
    <article
      className={cn(
        'cursor-pointer space-y-2 rounded-lg border bg-card p-3 text-sm shadow-xs transition-shadow hover:shadow-sm',
        overlay && 'rotate-1 cursor-grabbing shadow-lg',
      )}
    >
      <div className="min-w-0">
        <p className="line-clamp-2 font-medium leading-5">{lead.title}</p>
        <p className="truncate text-xs text-muted-foreground">{lead.companyName ? `${lead.contactName} · ${lead.companyName}` : lead.contactName}</p>
      </div>
      {lead.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {lead.tags.slice(0, 3).map((t) => (
            <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
              {t}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium tabular-nums">{lead.budget ? formatCompactCurrency(lead.budget, lead.currency || currency) : '—'}</span>
        <div className="flex items-center gap-1.5">
          {fu && lead.stage.type === 'OPEN' && (
            <Tooltip content={`Follow-up ${formatDate(lead.followUpAt, 'd MMM, h:mm a')}`}>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px]',
                  fu === 'overdue' ? 'bg-destructive/10 text-destructive' : fu === 'today' ? 'bg-warning/15 text-warning' : 'text-muted-foreground',
                )}
              >
                <CalendarClock className="size-3" />
                {formatDate(lead.followUpAt, 'd MMM')}
              </span>
            </Tooltip>
          )}
          {lead.assignedTo && <Avatar name={lead.assignedTo.name} src={lead.assignedTo.avatarUrl} size="xs" />}
        </div>
      </div>
    </article>
  );
}
