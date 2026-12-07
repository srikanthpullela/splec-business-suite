import { useEffect } from 'react';
import { Link } from 'react-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Play, Square, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import {
  formatClock,
  formatDuration,
  isoDateAddDays,
  timeEntryFormSchema,
  type CreateTimeEntryInput,
  type TimeEntryFormValues,
} from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { FieldError, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatDate } from '@/lib/utils';
import { useCreateTimeEntry, useTimeEntries } from '@/features/time/api';
import { billableDefault, useTimeProjects } from '@/features/time/components/ProjectTaskSelect';
import { useElapsedSeconds, useTimerActions } from '@/features/time/components/TimerCard';
import { useCompanyTimezone, useToday } from '@/features/time/utils';
import { useTask } from '../api';

/**
 * Time on a task (task drawer slot): logged vs estimate, start/stop a timer on the task, a quick
 * "log time" form and the latest entries. Renders nothing for people without time permissions.
 */
export function TaskTimePanel({ taskId, projectId }: { taskId: string; projectId: string }) {
  const { can } = useAuth();
  const canTrack = can('time.track');
  const viewAll = can('time.view_all');
  if (!canTrack && !viewAll) return null;
  return <Panel taskId={taskId} projectId={projectId} canTrack={canTrack} viewAll={viewAll} />;
}

function Panel({
  taskId,
  projectId,
  canTrack,
  viewAll,
}: {
  taskId: string;
  projectId: string;
  canTrack: boolean;
  viewAll: boolean;
}) {
  const tz = useCompanyTimezone();
  const today = useToday(tz);
  const task = useTask(taskId);
  const entries = useTimeEntries({
    taskId,
    pageSize: 5,
    sort: '-startedAt',
    running: false,
    all: viewAll || undefined,
  });
  const { running, seconds } = useElapsedSeconds(canTrack);
  const actions = useTimerActions();
  const runningHere = running?.task?.id === taskId;

  const logged = Number(task.data?.actualHours ?? 0);
  const estimate = task.data?.estimateHours ? Number(task.data.estimateHours) : null;
  const used = estimate ? Math.round((logged / estimate) * 100) : null;
  const over = estimate !== null && logged > estimate ? Math.round((logged - estimate) * 100) / 100 : 0;

  return (
    <section className="space-y-3" aria-label="Time tracking">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Time</h3>
        {canTrack &&
          (runningHere ? (
            <Button size="sm" variant="destructive" onClick={() => actions.stop()} loading={actions.stopping}>
              <Square className="fill-current" /> Stop ·{' '}
              <span className="font-mono tabular-nums">{formatClock(seconds)}</span>
            </Button>
          ) : (
            <Tooltip content={running ? 'Stops your current timer and starts one on this task' : undefined}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => actions.start({ taskId, description: null })}
                loading={actions.starting}
              >
                <Play className="fill-current" /> Start timer on this task
              </Button>
            </Tooltip>
          ))}
      </div>

      <div className="rounded-lg border p-3">
        {task.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span>
                <span className="font-semibold tabular-nums">{formatDuration(Math.round(logged * 60))}</span>
                <span className="text-muted-foreground"> logged in total</span>
              </span>
              <span className="text-muted-foreground">
                {estimate === null
                  ? 'No estimate'
                  : `of ${formatDuration(Math.round(estimate * 60))} estimated`}
              </span>
            </div>
            {used !== null && (
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={used}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Logged time against the estimate"
              >
                <div
                  className={cn(
                    'h-full rounded-full',
                    used > 100 ? 'bg-destructive' : used >= 90 ? 'bg-warning' : 'bg-primary',
                  )}
                  style={{ width: `${Math.min(100, used)}%` }}
                />
              </div>
            )}
            {over > 0 && (
              <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-destructive">
                <TriangleAlert className="size-3.5" /> {formatDuration(Math.round(over * 60))} over the
                estimate ({used}%)
              </p>
            )}
          </>
        )}
      </div>

      {canTrack && <QuickLog taskId={taskId} projectId={projectId} today={today} />}

      {entries.data && entries.data.items.length > 0 && (
        <div>
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <span>{viewAll ? 'Latest entries' : 'Your latest entries'}</span>
            <Link
              to={`/time?tab=reports&group=task&project=${projectId}`}
              className="hover:text-foreground hover:underline"
            >
              Reports
            </Link>
          </div>
          <ul className="divide-y rounded-lg border">
            {entries.data.items.map((e) => (
              <li key={e.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                {viewAll && e.member && <Avatar name={e.member.name} src={e.member.avatarUrl} size="xs" />}
                <span className="w-16 shrink-0 text-xs text-muted-foreground">
                  {e.date === today ? 'Today' : formatDate(e.date, 'd MMM')}
                </span>
                <span
                  className={cn('min-w-0 flex-1 truncate', !e.description && 'italic text-muted-foreground')}
                >
                  {e.description || (viewAll && e.member ? e.member.name : 'No description')}
                </span>
                {!e.isBillable && <span className="text-xs text-muted-foreground">Non-billable</span>}
                <span className="shrink-0 font-medium tabular-nums">{formatDuration(e.durationMinutes)}</span>
              </li>
            ))}
          </ul>
          {entries.data.total > entries.data.items.length && (
            <p className="mt-1 text-xs text-muted-foreground">
              {entries.data.total - entries.data.items.length} older{' '}
              {entries.data.total - entries.data.items.length === 1 ? 'entry' : 'entries'}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function QuickLog({ taskId, projectId, today }: { taskId: string; projectId: string; today: string }) {
  const create = useCreateTimeEntry();
  const { byId } = useTimeProjects();
  const defaults = (): TimeEntryFormValues => ({
    mode: 'duration',
    date: today,
    duration: '',
    startTime: '',
    endTime: '',
    description: '',
    projectId,
    taskId,
    isBillable: billableDefault(byId.get(projectId)),
  });
  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    setError,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<TimeEntryFormValues, unknown, CreateTimeEntryInput>({
    resolver: zodResolver(timeEntryFormSchema),
    defaultValues: defaults(),
  });
  const billingType = byId.get(projectId)?.billingType;
  // Apply the project's billable default once the project list has loaded, unless the user already chose.
  useEffect(() => {
    if (billingType && !dirtyFields.isBillable) setValue('isBillable', billingType !== 'NON_BILLABLE');
  }, [billingType]);

  const onSubmit = handleSubmit((v) =>
    create
      .mutateAsync(v)
      .then((e) => {
        toast.success(`Logged ${formatDuration(e.durationMinutes)} on ${e.task?.key ?? 'this task'}`);
        reset({ ...defaults(), date: v.date, isBillable: v.isBillable ?? true });
      })
      .catch((e) => {
        if (!applyApiErrors(e, setError, { fields: ['date'] }))
          toast.error("Couldn't log time", { description: apiErrorMessage(e) });
      }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-28"
          placeholder="1h 30m"
          aria-label="Duration"
          aria-invalid={errors.duration ? true : undefined}
          autoComplete="off"
          {...register('duration')}
        />
        <Input
          className="w-40"
          type="date"
          aria-label="Date"
          max={isoDateAddDays(today, 1)}
          aria-invalid={errors.date ? true : undefined}
          {...register('date')}
        />
        <Input
          className="min-w-40 flex-1"
          placeholder="Note (optional)"
          aria-label="Description"
          maxLength={1000}
          {...register('description')}
        />
        <Controller
          control={control}
          name="isBillable"
          render={({ field }) => (
            <label className="flex h-9 items-center gap-2 text-sm text-muted-foreground">
              <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Billable" />
              Billable
            </label>
          )}
        />
        <Button type="submit" size="sm" variant="secondary" loading={isSubmitting}>
          Log time
        </Button>
      </div>
      <FieldError message={errors.duration?.message ?? errors.date?.message} />
    </form>
  );
}
