import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  startSprintSchema,
  updateSprintSchema,
  type SprintCompletionDto,
  type SprintDetailDto,
  type SprintDto,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useSession } from '@/lib/auth';
import { pluralize } from '@/lib/utils';
import { useCompleteSprint, useCreateSprint, useSprints, useStartSprint, useUpdateSprint } from '../api';
import { Metric, addDays, todayInZone } from './shared';

// ───────────── Create / edit ─────────────

type SprintIn = z.input<typeof updateSprintSchema>;
type SprintOut = z.output<typeof updateSprintSchema>;

export interface SprintFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Project for a new sprint (ignored when editing). */
  projectId?: string;
  /** Sprint to edit; omit to create. */
  sprint?: SprintDto | null;
  onSaved?: (sprint: SprintDetailDto) => void;
}

export function SprintFormDialog({ open, onOpenChange, projectId, sprint, onSaved }: SprintFormDialogProps) {
  const isEdit = !!sprint;
  const create = useCreateSprint();
  const update = useUpdateSprint(sprint?.id ?? '');
  const datesLocked = sprint?.status === 'COMPLETED';
  const defaults: SprintIn = {
    name: sprint?.name ?? '',
    goal: sprint?.goal ?? '',
    startDate: sprint?.startDate ?? '',
    endDate: sprint?.endDate ?? '',
  };
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SprintIn, unknown, SprintOut>({
    resolver: zodResolver(updateSprintSchema),
    defaultValues: defaults,
  });

  useEffect(() => {
    if (open) reset(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sprint?.id]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      const saved = isEdit
        ? await update.mutateAsync(values)
        : await create.mutateAsync({ ...values, projectId: projectId ?? '' });
      toast.success(isEdit ? `${saved.name} updated` : `${saved.name} created`);
      onOpenChange(false);
      onSaved?.(saved);
    } catch (e) {
      if (!applyApiErrors(e, setError))
        toast.error(isEdit ? "Couldn't update the sprint" : "Couldn't create the sprint", {
          description: apiErrorMessage(e),
        });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>{isEdit ? `Edit ${sprint.name}` : 'New sprint'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? 'Update the sprint name, goal and dates.'
                : 'Plan a time-boxed iteration. Add tasks from the backlog, then start it when the team is ready.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4 sm:grid-cols-2">
            <FormField
              label="Name"
              required={isEdit}
              error={errors.name?.message}
              description={isEdit ? undefined : 'Leave empty to use the next sprint number.'}
              className="sm:col-span-2"
            >
              <Input
                autoFocus
                placeholder={isEdit ? undefined : 'e.g. Sprint 7'}
                {...register(
                  'name',
                  isEdit ? undefined : { setValueAs: (v: string) => (v?.trim() ? v : undefined) },
                )}
              />
            </FormField>
            <FormField label="Sprint goal" error={errors.goal?.message} className="sm:col-span-2">
              <Textarea rows={3} placeholder="What should this sprint achieve?" {...register('goal')} />
            </FormField>
            <FormField
              label="Start date"
              error={errors.startDate?.message}
              description={datesLocked ? 'Locked after completion.' : undefined}
            >
              <Input type="date" {...register('startDate', { disabled: datesLocked })} />
            </FormField>
            <FormField label="End date" error={errors.endDate?.message}>
              <Input type="date" {...register('endDate', { disabled: datesLocked })} />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {isEdit ? 'Save changes' : 'Create sprint'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Start ─────────────

type StartIn = z.input<typeof startSprintSchema>;
type StartOut = z.output<typeof startSprintSchema>;

const DURATIONS = [1, 2, 3, 4] as const;

export function StartSprintDialog({
  sprint,
  open,
  onOpenChange,
  backlogCount = 0,
  averageVelocity,
}: {
  sprint: SprintDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Tasks in the sprint still in the BACKLOG column (they move to To do). */
  backlogCount?: number;
  averageVelocity?: number | null;
}) {
  const session = useSession();
  const start = useStartSprint(sprint.id);
  const today = todayInZone(session.tenant?.timezone);
  const defaults: StartIn = {
    startDate: today,
    endDate: sprint.endDate && sprint.endDate >= today ? sprint.endDate : addDays(today, 13),
    goal: sprint.goal ?? '',
  };
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<StartIn, unknown, StartOut>({
    resolver: zodResolver(startSprintSchema),
    defaultValues: defaults,
  });

  useEffect(() => {
    if (open) reset(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sprint.id]);

  const { totalTasks, totalPoints, unestimatedTasks } = sprint.stats;
  const startDate = watch('startDate') || today;
  const overVelocity =
    averageVelocity !== null &&
    averageVelocity !== undefined &&
    averageVelocity > 0 &&
    totalPoints > averageVelocity * 1.15;

  const onSubmit = handleSubmit(async (values) => {
    try {
      const started = await start.mutateAsync(values);
      toast.success(`${started.name} started`, {
        description: `${pluralize(started.stats.totalTasks, 'task')} · ${started.committedPoints ?? 0} points committed`,
      });
      onOpenChange(false);
    } catch (e) {
      if (!applyApiErrors(e, setError))
        toast.error("Couldn't start the sprint", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>Start {sprint.name}</DialogTitle>
            <DialogDescription>
              The story points in the sprint now become the team's commitment for the burndown and velocity.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="grid grid-cols-2 gap-3 rounded-lg border bg-subtle/60 p-3">
              <Metric label="Committing" value={`${totalPoints} pts`} hint={pluralize(totalTasks, 'task')} />
              <Metric
                label="Average velocity"
                value={
                  averageVelocity !== null && averageVelocity !== undefined ? `${averageVelocity} pts` : '—'
                }
                hint={
                  averageVelocity !== null && averageVelocity !== undefined
                    ? 'last completed sprints'
                    : 'no completed sprints yet'
                }
              />
            </div>
            {unestimatedTasks > 0 && (
              <Alert variant="warning" title={`${pluralize(unestimatedTasks, 'task')} without story points`}>
                Unestimated tasks count as 0 points in the commitment and burndown.
              </Alert>
            )}
            {overVelocity && (
              <Alert variant="warning" title="More than the team usually completes">
                {totalPoints} points planned vs an average velocity of {averageVelocity} points.
              </Alert>
            )}
            {backlogCount > 0 && (
              <p className="text-xs text-muted-foreground">
                {pluralize(backlogCount, 'backlog item')} will move to To do.
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Start date" error={errors.startDate?.message}>
                <Input type="date" max={today} {...register('startDate')} />
              </FormField>
              <FormField label="End date" required error={errors.endDate?.message}>
                <Input type="date" min={today} {...register('endDate')} />
              </FormField>
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Sprint length">
              <span className="mr-1 text-xs text-muted-foreground">Length:</span>
              {DURATIONS.map((w) => (
                <Button
                  key={w}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setValue('endDate', addDays(startDate, w * 7 - 1), { shouldValidate: true })}
                >
                  {w} {w === 1 ? 'week' : 'weeks'}
                </Button>
              ))}
            </div>
            <FormField label="Sprint goal" error={errors.goal?.message}>
              <Textarea rows={3} placeholder="What should this sprint achieve?" {...register('goal')} />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={totalTasks === 0}>
              Start sprint
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Complete ─────────────

const NEW_SPRINT = '__new__';
const BACKLOG = 'backlog';

export function CompleteSprintDialog({
  sprint,
  open,
  onOpenChange,
  onCompleted,
}: {
  sprint: SprintDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted?: (result: SprintCompletionDto) => void;
}) {
  const complete = useCompleteSprint(sprint.id);
  const create = useCreateSprint();
  const planned = useSprints(
    { projectId: sprint.projectId, status: 'PLANNED', sort: 'createdAt', pageSize: 50 },
    open,
  );
  const [target, setTarget] = useState<string>(BACKLOG);
  const [busy, setBusy] = useState(false);
  const { totalTasks, doneTasks, totalPoints, donePoints } = sprint.stats;
  const openTasks = totalTasks - doneTasks;

  useEffect(() => {
    if (open) setTarget(planned.data?.items[0]?.id ?? BACKLOG);
  }, [open, planned.data]);

  const submit = async () => {
    setBusy(true);
    try {
      let moveOpenTasksTo = target;
      if (openTasks > 0 && target === NEW_SPRINT)
        moveOpenTasksTo = (await create.mutateAsync({ projectId: sprint.projectId })).id;
      const result = await complete.mutateAsync({
        moveOpenTasksTo: openTasks > 0 ? moveOpenTasksTo : BACKLOG,
      });
      const destination = result.movedTo.type === 'sprint' ? result.movedTo.sprint.name : 'the backlog';
      toast.success(`${sprint.name} completed`, {
        description: `${result.completedPoints} of ${result.committedPoints} committed points done${result.carriedOver ? ` · ${pluralize(result.carriedOver, 'open task')} moved to ${destination}` : ''}`,
      });
      onOpenChange(false);
      onCompleted?.(result);
    } catch (e) {
      toast.error("Couldn't complete the sprint", { description: apiErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Complete {sprint.name}</DialogTitle>
          <DialogDescription>
            Close the sprint and decide where unfinished work goes. Completed sprints are read-only.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-3 gap-3 rounded-lg border bg-subtle/60 p-3">
            <Metric label="Done" value={`${doneTasks}/${totalTasks}`} hint="tasks" />
            <Metric
              label="Completed"
              value={`${donePoints} pts`}
              hint={`of ${sprint.committedPoints ?? totalPoints} committed`}
            />
            <Metric label="Open" value={openTasks} hint={`${totalPoints - donePoints} pts`} />
          </div>
          {openTasks > 0 ? (
            <FormField
              label={`Move ${pluralize(openTasks, 'open task')} to`}
              description="Tasks keep their status; only their sprint changes."
            >
              <Select value={target} onChange={(e) => setTarget(e.target.value)} disabled={planned.isLoading}>
                <option value={BACKLOG}>Backlog</option>
                {(planned.data?.items ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} (planned · {s.stats.totalPoints} pts)
                  </option>
                ))}
                <option value={NEW_SPRINT}>A new sprint</option>
              </Select>
            </FormField>
          ) : (
            <Alert variant="success" title="Every task in this sprint is done">
              Nice work — nothing needs to be carried over.
            </Alert>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            Complete sprint
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
