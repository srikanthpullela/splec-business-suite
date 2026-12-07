import { useEffect, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronDown, ChevronUp, GripVertical, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { DASHBOARD_WIDGETS, DEFAULT_DASHBOARD_LAYOUT, widgetAllowed, type DashboardLayout, type DashboardWidgetId } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { apiErrorMessage } from '@/lib/api';
import { useSession } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { useSaveDashboardLayout } from '../api';

type Item = { id: DashboardWidgetId; visible: boolean };

const DEF = new Map(DASHBOARD_WIDGETS.map((w) => [w.id, w]));

function Row({ item, index, count, onToggle, onMove }: { item: Item; index: number; count: number; onToggle: (v: boolean) => void; onMove: (to: number) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const def = DEF.get(item.id)!;
  const switchId = `widget-${item.id}`;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('flex items-center gap-2 rounded-lg border bg-card px-2 py-2', isDragging && 'relative z-10 shadow-lg ring-2 ring-primary/30')}
    >
      <button
        type="button"
        className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-accent active:cursor-grabbing"
        aria-label={`Drag to reorder ${def.label}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" />
      </button>
      <label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer">
        <p className={cn('text-sm font-medium', !item.visible && 'text-muted-foreground')}>{def.label}</p>
        <p className="truncate text-xs text-muted-foreground">{def.description}</p>
      </label>
      <div className="flex items-center">
        <Button type="button" variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Move ${def.label} up`}>
          <ChevronUp />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label={`Move ${def.label} down`}>
          <ChevronDown />
        </Button>
      </div>
      <Switch id={switchId} checked={item.visible} onCheckedChange={onToggle} aria-label={`Show ${def.label}`} />
    </li>
  );
}

export function CustomizeDialog({ open, onOpenChange, layout }: { open: boolean; onOpenChange: (o: boolean) => void; layout: DashboardLayout }) {
  const session = useSession();
  const save = useSaveDashboardLayout();
  const allowed = (id: DashboardWidgetId) => widgetAllowed(id, session.permissions);
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    if (open) setItems(layout.widgets.filter((w) => allowed(w.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, layout]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setItems((prev) => arrayMove(prev, prev.findIndex((i) => i.id === e.active.id), prev.findIndex((i) => i.id === e.over!.id)));
  };

  const onSave = () => {
    // Keep widgets this user can't see (e.g. after a role change) at the end, untouched.
    const hidden = layout.widgets.filter((w) => !allowed(w.id));
    save.mutate(
      { widgets: [...items, ...hidden] },
      {
        onSuccess: () => {
          toast.success('Dashboard updated');
          onOpenChange(false);
        },
        onError: (err) => toast.error("Couldn't save your dashboard", { description: apiErrorMessage(err) }),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Customize dashboard</DialogTitle>
          <DialogDescription>Show, hide and reorder widgets. Your layout is saved to your account.</DialogDescription>
        </DialogHeader>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            <ul className="max-h-[55vh] space-y-1.5 overflow-y-auto pr-1">
              {items.map((item, index) => (
                <Row
                  key={item.id}
                  item={item}
                  index={index}
                  count={items.length}
                  onToggle={(visible) => setItems((prev) => prev.map((p) => (p.id === item.id ? { ...p, visible } : p)))}
                  onMove={(to) => setItems((prev) => arrayMove(prev, index, to))}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        <DialogFooter className="sm:justify-between">
          <Button type="button" variant="ghost" onClick={() => setItems(DEFAULT_DASHBOARD_LAYOUT.widgets.filter((w) => allowed(w.id)))}>
            <RotateCcw /> Reset to default
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={onSave} loading={save.isPending}>
              Save layout
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
