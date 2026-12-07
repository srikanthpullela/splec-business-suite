import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import {
  formatDuration,
  isoDateAddDays,
  timeEntryFormSchema,
  type CreateTimeEntryInput,
  type TimeEntryDto,
  type TimeEntryFormValues,
  type UpdateTimeEntryInput,
} from '@splec/shared';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCreateTimeEntry, useUpdateTimeEntry } from '../api';
import { useCompanyTimezone, useToday } from '../utils';
import { ProjectSelect, TaskSelect, billableDefault } from './ProjectTaskSelect';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this entry; omit to log new time. */
  entry?: TimeEntryDto | null;
  /** Prefill for new entries (e.g. a day picked in the timesheet). */
  defaults?: Partial<TimeEntryFormValues>;
}

const TIMING_FIELDS = ['mode', 'date', 'duration', 'startTime', 'endTime'] as const;

function initialValues(
  entry: TimeEntryDto | null | undefined,
  today: string,
  defaults?: Partial<TimeEntryFormValues>,
): TimeEntryFormValues {
  if (entry) {
    return {
      mode: entry.startTime && entry.endTime && entry.endTime > entry.startTime ? 'range' : 'duration',
      date: entry.date,
      duration: formatDuration(entry.durationMinutes),
      startTime: entry.startTime ?? '09:00',
      endTime: entry.endTime ?? '',
      description: entry.description ?? '',
      projectId: entry.project?.id ?? '',
      taskId: entry.task?.id ?? '',
      isBillable: entry.isBillable,
    };
  }
  return {
    mode: 'duration',
    date: today,
    duration: '',
    startTime: '09:00',
    endTime: '',
    description: '',
    projectId: '',
    taskId: '',
    isBillable: true,
    ...defaults,
  };
}

/** Log time manually, or edit a stopped entry. Times are wall-clock times in the company timezone. */
export function LogTimeDialog({ open, onOpenChange, entry, defaults }: Props) {
  const tz = useCompanyTimezone();
  const today = useToday(tz);
  const create = useCreateTimeEntry();
  const update = useUpdateTimeEntry();
  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<TimeEntryFormValues, unknown, CreateTimeEntryInput>({
    resolver: zodResolver(timeEntryFormSchema),
    defaultValues: initialValues(entry, today, defaults),
  });

  // Reset only when the dialog opens (not on every prop change while editing).
  useEffect(() => {
    if (open) reset(initialValues(entry, today, defaults));
  }, [open, entry?.id]);

  const mode = watch('mode');
  const projectId = watch('projectId');

  const onSubmit = handleSubmit(async (v) => {
    try {
      if (entry) {
        // Only send what changed, so untouched timer entries keep their exact times.
        const body: UpdateTimeEntryInput = {};
        if (TIMING_FIELDS.some((f) => dirtyFields[f]))
          Object.assign(body, {
            date: v.date,
            startTime: v.startTime,
            endTime: v.endTime,
            durationMinutes: v.durationMinutes,
          });
        if (dirtyFields.projectId || dirtyFields.taskId)
          Object.assign(body, { projectId: v.projectId, taskId: v.taskId });
        if (dirtyFields.description) body.description = v.description;
        if (dirtyFields.isBillable) body.isBillable = v.isBillable;
        if (Object.keys(body).length)
          await update.mutateAsync({ id: entry.id, body, previousTaskId: entry.task?.id });
        toast.success('Time entry updated');
      } else {
        const saved = await create.mutateAsync(v);
        toast.success(`Logged ${formatDuration(saved.durationMinutes)}`, {
          description: saved.task
            ? `${saved.task.key} · ${saved.task.title}`
            : (saved.project?.name ?? undefined),
        });
      }
      onOpenChange(false);
    } catch (e) {
      if (
        !applyApiErrors(e, setError, {
          fields: ['date', 'startTime', 'endTime', 'description', 'projectId', 'taskId'],
        })
      ) {
        toast.error(entry ? "Couldn't update the entry" : "Couldn't log time", {
          description: apiErrorMessage(e),
        });
      }
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{entry ? 'Edit time entry' : 'Log time manually'}</DialogTitle>
          <DialogDescription>
            Times are in company time ({tz}). Submitted or approved weeks can’t be changed.
          </DialogDescription>
        </DialogHeader>
        <form id="log-time-form" onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Date" required error={errors.date?.message}>
              <Input type="date" max={isoDateAddDays(today, 1)} {...register('date')} />
            </FormField>
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium leading-none" id="log-time-mode-label">
                Time
              </span>
              <Controller
                control={control}
                name="mode"
                render={({ field }) => (
                  <div
                    role="radiogroup"
                    aria-labelledby="log-time-mode-label"
                    className="flex h-9 w-full gap-1 rounded-lg bg-muted p-1"
                  >
                    {(['duration', 'range'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={field.value === m}
                        onClick={() => field.onChange(m)}
                        className={cn(
                          'flex-1 rounded-md text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                          field.value === m && 'bg-background text-foreground shadow-sm',
                        )}
                      >
                        {m === 'duration' ? 'Duration' : 'Start – end'}
                      </button>
                    ))}
                  </div>
                )}
              />
            </div>
          </div>

          {mode === 'duration' ? (
            <FormField
              label="Duration"
              required
              error={errors.duration?.message}
              description="e.g. 1h 30m, 45m, 1.5 or 1:30"
            >
              <Input placeholder="1h 30m" autoComplete="off" inputMode="text" {...register('duration')} />
            </FormField>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <FormField label="Start" required error={errors.startTime?.message}>
                <Input type="time" {...register('startTime')} />
              </FormField>
              <FormField label="End" required error={errors.endTime?.message}>
                <Input type="time" {...register('endTime')} />
              </FormField>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Project" error={errors.projectId?.message}>
              <ProjectSelect
                value={projectId}
                current={entry?.project}
                onValueChange={(id, project) => {
                  setValue('projectId', id, { shouldDirty: true });
                  setValue('taskId', '', { shouldDirty: true });
                  setValue('isBillable', billableDefault(project), { shouldDirty: true });
                }}
              />
            </FormField>
            <FormField label="Task" error={errors.taskId?.message}>
              <TaskSelect
                projectId={projectId}
                value={watch('taskId')}
                current={entry?.task}
                onValueChange={(id) => setValue('taskId', id, { shouldDirty: true })}
              />
            </FormField>
          </div>

          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={2} placeholder="What did you work on?" {...register('description')} />
          </FormField>

          <Controller
            control={control}
            name="isBillable"
            render={({ field }) => (
              <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
                <span>
                  <span className="block text-sm font-medium">Billable</span>
                  <span className="block text-xs text-muted-foreground">
                    Counts towards billable hours and amounts in reports.
                  </span>
                </span>
                <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Billable" />
              </label>
            )}
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="log-time-form" loading={isSubmitting}>
            {entry ? 'Save changes' : 'Log time'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
