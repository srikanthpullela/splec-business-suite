import { useMemo, useState, type ReactNode } from 'react';
import { Lock, Pencil, Play, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatDuration, type TimeEntryDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { useDeleteTimeEntry } from '../api';
import { dayLabel } from '../utils';

interface Props {
  entries: TimeEntryDto[];
  today: string;
  onEdit?: (entry: TimeEntryDto) => void;
  /** Start a new timer with the same project, task and description. */
  onResume?: (entry: TimeEntryDto) => void;
  showMember?: boolean;
  empty?: ReactNode;
}

/** Completed entries grouped by day (newest first) with per-day totals. */
export function EntryDayList({ entries, today, onEdit, onResume, showMember, empty }: Props) {
  const del = useDeleteTimeEntry();
  const [deleting, setDeleting] = useState<TimeEntryDto | null>(null);
  const days = useMemo(() => {
    const map = new Map<string, TimeEntryDto[]>();
    for (const e of entries) {
      if (e.isRunning) continue;
      map.set(e.date, [...(map.get(e.date) ?? []), e]);
    }
    return [...map.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [entries]);

  if (!days.length) return <>{empty ?? null}</>;
  return (
    <div className="space-y-5">
      {days.map(([date, list]) => {
        const total = list.reduce((s, e) => s + (e.durationMinutes ?? 0), 0);
        return (
          <section key={date} aria-label={dayLabel(date, today)}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2 border-b pb-1.5">
              <h4 className="text-sm font-semibold">
                {dayLabel(date, today)}
                {date !== today && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {formatDate(date, 'd MMM yyyy')}
                  </span>
                )}
              </h4>
              <span className="text-sm font-medium tabular-nums text-muted-foreground">
                {formatDuration(total)}
              </span>
            </div>
            <ul className="divide-y">
              {list.map((e) => (
                <EntryRow
                  key={e.id}
                  entry={e}
                  showMember={showMember}
                  onEdit={onEdit}
                  onResume={onResume}
                  onDelete={() => setDeleting(e)}
                />
              ))}
            </ul>
          </section>
        );
      })}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        destructive
        title="Delete this time entry?"
        description={
          deleting
            ? `${formatDuration(deleting.durationMinutes)} on ${formatDate(deleting.date)}${deleting.description ? ` · ${deleting.description}` : ''}`
            : undefined
        }
        confirmLabel="Delete entry"
        onConfirm={() =>
          del
            .mutateAsync(deleting!)
            .then(() => toast.success('Time entry deleted'))
            .catch((err) => {
              toast.error("Couldn't delete the entry", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
    </div>
  );
}

function EntryRow({
  entry: e,
  showMember,
  onEdit,
  onResume,
  onDelete,
}: {
  entry: TimeEntryDto;
  showMember?: boolean;
  onEdit?: (e: TimeEntryDto) => void;
  onResume?: (e: TimeEntryDto) => void;
  onDelete: () => void;
}) {
  const canChange = e.canEdit && !!onEdit;
  return (
    <li className="group flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 sm:flex-nowrap">
      {showMember && e.member && <Avatar name={e.member.name} src={e.member.avatarUrl} size="xs" />}
      <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">
        {e.startTime && e.endTime ? `${e.startTime} – ${e.endTime}` : 'Duration only'}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-sm', !e.description && 'italic text-muted-foreground')}>
          {e.description || 'No description'}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {showMember && e.member ? `${e.member.name} · ` : ''}
          {e.task
            ? `${e.task.key} · ${e.task.title}`
            : e.project
              ? `${e.project.code} · ${e.project.name}`
              : 'No project'}
        </p>
      </div>
      <Badge variant={e.isBillable ? 'success' : 'neutral'} className="shrink-0">
        {e.isBillable ? 'Billable' : 'Non-billable'}
      </Badge>
      <span className="w-16 shrink-0 text-right text-sm font-medium tabular-nums">
        {formatDuration(e.durationMinutes)}
      </span>
      <div className="flex w-24 shrink-0 justify-end gap-0.5">
        {e.locked ? (
          <Tooltip
            content={`Week ${e.timesheetStatus === 'APPROVED' ? 'approved' : 'submitted'} — reopen it to make changes`}
          >
            <span
              className="inline-flex size-8 items-center justify-center text-muted-foreground"
              aria-label="Locked"
            >
              <Lock className="size-3.5" />
            </span>
          </Tooltip>
        ) : (
          <>
            {onResume && (
              <Tooltip content="Start a timer like this">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => onResume(e)}
                  aria-label="Start a timer like this"
                >
                  <Play />
                </Button>
              </Tooltip>
            )}
            {canChange && (
              <>
                <Tooltip content="Edit">
                  <Button variant="ghost" size="icon-sm" onClick={() => onEdit!(e)} aria-label="Edit entry">
                    <Pencil />
                  </Button>
                </Tooltip>
                <Tooltip content="Delete">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={onDelete}
                    aria-label="Delete entry"
                  >
                    <Trash2 />
                  </Button>
                </Tooltip>
              </>
            )}
          </>
        )}
      </div>
    </li>
  );
}
