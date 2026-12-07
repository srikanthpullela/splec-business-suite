import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { PIPELINE_STAGE_TYPES, enumLabel, type PipelineStageDto, type PipelineStageType } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, enumOptions } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { cn, pluralize } from '@/lib/utils';
import { useCreateStage, useDeleteStage, usePipelineStages, useReorderStages, useUpdateStage } from '../api';
import { STAGE_COLORS } from './shared';

export function StageSettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const stages = usePipelineStages();
  const reorder = useReorderStages();
  const create = useCreateStage();
  const [name, setName] = useState('');
  const [type, setType] = useState<PipelineStageType>('OPEN');
  const [toDelete, setToDelete] = useState<PipelineStageDto | null>(null);
  const remove = useDeleteStage();

  const list = stages.data ?? [];

  const move = async (index: number, dir: -1 | 1) => {
    const ids = list.map((s) => s.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + dir, 0, id);
    try {
      await reorder.mutateAsync(ids);
    } catch (e) {
      toast.error("Couldn't reorder stages", { description: apiErrorMessage(e) });
    }
  };

  const add = async () => {
    if (!name.trim()) return;
    try {
      await create.mutateAsync({ name: name.trim(), type, color: STAGE_COLORS[list.length % STAGE_COLORS.length] });
      setName('');
      setType('OPEN');
      toast.success('Stage added');
    } catch (e) {
      toast.error("Couldn't add stage", { description: apiErrorMessage(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Pipeline stages</DialogTitle>
          <DialogDescription>
            Rename, recolour, reorder or add stages. Keep at least one open, one won and one lost stage. Stages that still have leads can’t be deleted.
          </DialogDescription>
        </DialogHeader>
        {stages.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : stages.error ? (
          <ErrorState error={stages.error} onRetry={() => stages.refetch()} compact />
        ) : (
          <ul className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {list.map((s, i) => (
              <StageRow
                key={s.id}
                stage={s}
                first={i === 0}
                last={i === list.length - 1}
                busy={reorder.isPending}
                onUp={() => move(i, -1)}
                onDown={() => move(i, 1)}
                onDelete={() => setToDelete(s)}
              />
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3 sm:flex-row sm:items-center">
          <Input
            aria-label="New stage name"
            placeholder="New stage name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void add()}
          />
          <div className="sm:w-36">
            <Select aria-label="New stage type" value={type} onChange={(e) => setType(e.target.value as PipelineStageType)} options={enumOptions(PIPELINE_STAGE_TYPES, enumLabel)} />
          </div>
          <Button onClick={add} loading={create.isPending} disabled={!name.trim()}>
            <Plus /> Add stage
          </Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
        <ConfirmDialog
          open={!!toDelete}
          onOpenChange={(o) => !o && setToDelete(null)}
          destructive
          title={`Delete “${toDelete?.name}”?`}
          description="This stage will be removed from your pipeline."
          confirmLabel="Delete stage"
          onConfirm={async () => {
            if (!toDelete) return;
            try {
              await remove.mutateAsync(toDelete.id);
              toast.success('Stage deleted');
            } catch (e) {
              toast.error("Couldn't delete stage", { description: apiErrorMessage(e) });
              throw e;
            }
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function StageRow({
  stage,
  first,
  last,
  busy,
  onUp,
  onDown,
  onDelete,
}: {
  stage: PipelineStageDto;
  first: boolean;
  last: boolean;
  busy: boolean;
  onUp: () => void;
  onDown: () => void;
  onDelete: () => void;
}) {
  const update = useUpdateStage();
  const [name, setName] = useState(stage.name);
  useEffect(() => setName(stage.name), [stage.name]);

  const save = async (patch: { name?: string; color?: string; type?: PipelineStageType }) => {
    try {
      await update.mutateAsync({ id: stage.id, ...patch });
    } catch (e) {
      setName(stage.name);
      toast.error("Couldn't update stage", { description: apiErrorMessage(e) });
    }
  };

  const color = stage.color ?? '#64748b';
  return (
    <li className="flex items-center gap-2 rounded-lg border bg-card p-2">
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Colour of ${stage.name}`}
            className="size-7 shrink-0 rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ backgroundColor: color }}
          />
        </PopoverTrigger>
        <PopoverContent className="w-auto p-2">
          <div className="grid grid-cols-5 gap-1.5">
            {STAGE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                onClick={() => save({ color: c })}
                className={cn('size-6 rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-ring', c === color && 'ring-2 ring-ring ring-offset-1')}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <Input
        aria-label="Stage name"
        className="h-8"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name.trim() !== stage.name && void save({ name: name.trim() })}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <div className="w-28 shrink-0">
        <Tooltip content={stage.leadCount ? 'Move leads out of this stage to change its type' : undefined}>
          <span>
            <Select
              aria-label="Stage type"
              className="h-8"
              value={stage.type}
              disabled={stage.leadCount > 0 || update.isPending}
              onChange={(e) => save({ type: e.target.value as PipelineStageType })}
              options={enumOptions(PIPELINE_STAGE_TYPES, enumLabel)}
            />
          </span>
        </Tooltip>
      </div>
      <Badge variant="neutral" className="hidden shrink-0 sm:inline-flex">
        {pluralize(stage.leadCount, 'lead')}
      </Badge>
      <div className="flex shrink-0">
        <Button variant="ghost" size="icon-sm" aria-label="Move up" disabled={first || busy} onClick={onUp}>
          <ArrowUp />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Move down" disabled={last || busy} onClick={onDown}>
          <ArrowDown />
        </Button>
        <Tooltip content={stage.leadCount ? 'This stage still has leads' : 'Delete stage'}>
          <span>
            <Button variant="ghost" size="icon-sm" aria-label={`Delete ${stage.name}`} disabled={stage.leadCount > 0} onClick={onDelete}>
              <Trash2 />
            </Button>
          </span>
        </Tooltip>
      </div>
    </li>
  );
}
