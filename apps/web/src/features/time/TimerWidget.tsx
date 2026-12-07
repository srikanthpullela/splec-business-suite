import { useState } from 'react';
import { Link } from 'react-router';
import { Play, Square, Timer } from 'lucide-react';
import { formatClock } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { useAuth } from '@/lib/auth';
import { ProjectSelect, TaskSelect, billableDefault } from './components/ProjectTaskSelect';
import {
  draftToInput,
  emptyDraft,
  useElapsedSeconds,
  useTimerActions,
  type TimerDraft,
} from './components/TimerCard';

/**
 * Top-bar timer: a compact pill with the live elapsed time while a timer runs, otherwise a subtle
 * "Start timer" button. Renders nothing for people who can't track time. Polls the timer every 60s.
 */
export function TimerWidget() {
  const { can, session } = useAuth();
  if (!session?.tenant || !can('time.track')) return null;
  return <TimerWidgetInner />;
}

function TimerWidgetInner() {
  const { running, seconds } = useElapsedSeconds();
  const actions = useTimerActions();
  if (!running) return <StartTimerPopover />;
  const what = running.task
    ? `${running.task.key} · ${running.task.title}`
    : running.project
      ? `${running.project.code} · ${running.project.name}`
      : 'No project';
  return (
    <div className="flex h-8 items-center gap-1 rounded-full border border-primary/25 bg-primary-soft pl-2.5 pr-0.5 text-primary-soft-foreground">
      <Tooltip
        side="bottom"
        content={
          <span className="block max-w-64">
            <span className="block truncate">{running.description || 'No description'}</span>
            <span className="block truncate font-normal opacity-80">{what}</span>
          </span>
        }
      >
        <Link
          to="/time"
          className="flex items-center gap-2 rounded-full text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Timer running for ${formatClock(seconds)}: ${what}`}
        >
          <span className="relative flex size-2" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-primary" />
          </span>
          <span className="font-mono tabular-nums">{formatClock(seconds)}</span>
        </Link>
      </Tooltip>
      <Tooltip content="Stop timer" side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 rounded-full hover:bg-primary/15"
          aria-label="Stop timer"
          onClick={() => actions.stop()}
          loading={actions.stopping}
        >
          {!actions.stopping && <Square className="size-3 fill-current" />}
        </Button>
      </Tooltip>
    </div>
  );
}

function StartTimerPopover() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<TimerDraft>(emptyDraft);
  const actions = useTimerActions();
  const start = () =>
    actions.start(draftToInput(draft), () => {
      setDraft(emptyDraft);
      setOpen(false);
    });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="Start timer" side="bottom">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Start timer">
            <Timer />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-80 space-y-3">
        <p className="text-sm font-semibold">Start a timer</p>
        <Input
          autoFocus
          aria-label="What are you working on?"
          placeholder="What are you working on?"
          value={draft.description}
          maxLength={1000}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && start()}
        />
        <ProjectSelect
          aria-label="Project"
          value={draft.projectId}
          onValueChange={(projectId, project) =>
            setDraft({ ...draft, projectId, taskId: '', isBillable: billableDefault(project) })
          }
        />
        <TaskSelect
          aria-label="Task"
          projectId={draft.projectId}
          value={draft.taskId}
          onValueChange={(taskId) => setDraft({ ...draft, taskId })}
        />
        <label className="flex items-center justify-between gap-2 text-sm">
          Billable
          <Switch
            checked={draft.isBillable}
            onCheckedChange={(isBillable) => setDraft({ ...draft, isBillable })}
            aria-label="Billable"
          />
        </label>
        <div className="flex items-center justify-between gap-2 pt-1">
          <Link
            to="/time"
            className="text-xs text-muted-foreground hover:text-foreground hover:underline"
            onClick={() => setOpen(false)}
          >
            Open time tracking
          </Link>
          <Button size="sm" onClick={start} loading={actions.starting}>
            <Play className="fill-current" /> Start
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
