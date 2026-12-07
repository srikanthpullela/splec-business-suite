import { useEffect, useState } from 'react';
import { Play, Square } from 'lucide-react';
import { toast } from 'sonner';
import { formatClock, formatDuration, type StartTimerInput, type TimeEntryDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useStartTimer, useStopTimer, useTimer, useUpdateTimeEntry } from '../api';
import { serverOffset, useNow } from '../utils';
import { ProjectSelect, TaskSelect, billableDefault } from './ProjectTaskSelect';

export interface TimerDraft {
  description: string;
  projectId: string;
  taskId: string;
  isBillable: boolean;
}

export const emptyDraft: TimerDraft = { description: '', projectId: '', taskId: '', isBillable: true };

export const draftToInput = (d: TimerDraft): StartTimerInput => ({
  description: d.description.trim() || null,
  projectId: d.projectId || null,
  taskId: d.taskId || null,
  isBillable: d.isBillable,
});

/** Live elapsed seconds of the running timer (ticks client-side, corrected for server clock skew). */
export function useElapsedSeconds(enabled = true): {
  running: TimeEntryDto | null;
  seconds: number;
  isLoading: boolean;
  warning: string | null;
} {
  const timer = useTimer(enabled);
  const running = timer.data?.running ?? null;
  const now = useNow(!!running);
  const offset = serverOffset(timer.data?.serverTime, timer.dataUpdatedAt);
  const seconds = running
    ? Math.max(0, Math.floor((now + offset - Date.parse(running.startedAt)) / 1000))
    : 0;
  return { running, seconds, isLoading: timer.isLoading, warning: timer.data?.warning ?? null };
}

/** Shared start/stop handlers with consistent toasts. */
export function useTimerActions() {
  const start = useStartTimer();
  const stop = useStopTimer();
  return {
    start: (input: StartTimerInput, onDone?: () => void) =>
      start.mutate(input, {
        onSuccess: (res) => {
          if (res.stopped)
            toast.success(`Previous timer stopped · ${formatDuration(res.stopped.durationMinutes)} logged`);
          if (res.warning) toast.warning(res.warning);
          onDone?.();
        },
        onError: (e) => toast.error("Couldn't start the timer", { description: apiErrorMessage(e) }),
      }),
    stop: (onDone?: () => void) =>
      stop.mutate(undefined, {
        onSuccess: (res) => {
          const s = res.stopped;
          toast.success(`Logged ${formatDuration(s?.durationMinutes)}`, {
            description: s?.task
              ? `${s.task.key} · ${s.task.title}`
              : (s?.project?.name ?? s?.description ?? undefined),
          });
          if (res.warning) toast.warning(res.warning, { duration: 10_000 });
          onDone?.();
        },
        onError: (e) => toast.error("Couldn't stop the timer", { description: apiErrorMessage(e) }),
      }),
    starting: start.isPending,
    stopping: stop.isPending,
  };
}

/** The big timer on the Track tab: pick what you're working on, start, and stop. */
export function TimerCard({
  draft,
  onDraftChange,
}: {
  draft: TimerDraft;
  onDraftChange: (d: TimerDraft) => void;
}) {
  const { running, seconds, isLoading, warning } = useElapsedSeconds();
  const actions = useTimerActions();
  const update = useUpdateTimeEntry();
  const [desc, setDesc] = useState(running?.description ?? '');
  useEffect(() => setDesc(running?.description ?? ''), [running?.id, running?.description]);

  const saveDescription = () => {
    if (!running || desc.trim() === (running.description ?? '')) return;
    update.mutate(
      { id: running.id, body: { description: desc.trim() || null } },
      { onError: (e) => toast.error("Couldn't save the description", { description: apiErrorMessage(e) }) },
    );
  };

  if (isLoading) return <Skeleton className="h-36 w-full rounded-xl" />;

  return (
    <Card className={cn('overflow-hidden', running && 'border-primary/40 ring-1 ring-primary/15')}>
      <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center">
        <div className="min-w-0 flex-1 space-y-3">
          {running ? (
            <>
              <div className="flex items-center gap-2 text-xs font-medium text-primary">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-primary" />
                </span>
                Timer running
              </div>
              <Input
                aria-label="What are you working on?"
                placeholder="What are you working on?"
                value={desc}
                maxLength={1000}
                onChange={(e) => setDesc(e.target.value)}
                onBlur={saveDescription}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                className="h-10 text-base"
              />
              <p className="truncate text-sm text-muted-foreground">
                {running.task
                  ? `${running.task.key} · ${running.task.title}`
                  : running.project
                    ? `${running.project.code} · ${running.project.name}`
                    : 'No project'}
                {' · '}
                {running.isBillable ? 'Billable' : 'Non-billable'}
                {running.startTime && ` · started ${running.startTime}`}
              </p>
            </>
          ) : (
            <>
              <Input
                aria-label="What are you working on?"
                placeholder="What are you working on?"
                value={draft.description}
                maxLength={1000}
                onChange={(e) => onDraftChange({ ...draft, description: e.target.value })}
                onKeyDown={(e) =>
                  e.key === 'Enter' && actions.start(draftToInput(draft), () => onDraftChange(emptyDraft))
                }
                className="h-10 text-base"
              />
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <ProjectSelect
                  aria-label="Project"
                  value={draft.projectId}
                  onValueChange={(projectId, project) =>
                    onDraftChange({ ...draft, projectId, taskId: '', isBillable: billableDefault(project) })
                  }
                />
                <TaskSelect
                  aria-label="Task"
                  projectId={draft.projectId}
                  value={draft.taskId}
                  onValueChange={(taskId) => onDraftChange({ ...draft, taskId })}
                />
                <label className="flex h-9 items-center gap-2 rounded-lg border px-3 text-sm">
                  <Switch
                    checked={draft.isBillable}
                    onCheckedChange={(isBillable) => onDraftChange({ ...draft, isBillable })}
                    aria-label="Billable"
                  />
                  Billable
                </label>
              </div>
            </>
          )}
        </div>
        <div className="flex items-center justify-between gap-4 lg:flex-col lg:items-end lg:justify-center">
          <span
            className={cn(
              'font-mono text-4xl font-semibold tabular-nums tracking-tight',
              !running && 'text-muted-foreground/60',
            )}
            aria-live="off"
            role="timer"
          >
            {formatClock(seconds)}
          </span>
          {running ? (
            <Button
              size="lg"
              variant="destructive"
              onClick={() => actions.stop()}
              loading={actions.stopping}
              className="min-w-32"
            >
              <Square className="fill-current" /> Stop
            </Button>
          ) : (
            <Button
              size="lg"
              onClick={() => actions.start(draftToInput(draft), () => onDraftChange(emptyDraft))}
              loading={actions.starting}
              className="min-w-32"
            >
              <Play className="fill-current" /> Start
            </Button>
          )}
        </div>
      </div>
      {warning && (
        <div className="px-5 pb-5">
          <Alert variant="warning">{warning}</Alert>
        </div>
      )}
    </Card>
  );
}
