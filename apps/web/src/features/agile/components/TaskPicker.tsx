import { useEffect, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { PLANNABLE_TASK_STATUSES, type AgileTaskDto, type ReleaseDto, type SprintDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useDebouncedValue } from '@/lib/hooks';
import { cn, pluralize } from '@/lib/utils';
import { PriorityIcon, TaskStatusBadge, TaskTypeIcon } from '@/features/tasks/components/meta';
import { useAddReleaseTasks, useAddSprintTasks, useReleaseCandidates, useSprintBacklog } from '../api';
import { Points } from './shared';

interface TaskPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  items: AgileTaskDto[] | undefined;
  total?: number;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  search: string;
  onSearchChange: (q: string) => void;
  confirmLabel: (count: number) => string;
  onConfirm: (ids: string[]) => Promise<unknown>;
  emptyText: string;
  /** Extra context per row, e.g. "In Spring 1.0 — will move". */
  note?: (task: AgileTaskDto) => ReactNode;
}

/** Searchable multi-select of tasks (keyboard friendly: every row is a labelled checkbox). */
function TaskPickerDialog({
  open,
  onOpenChange,
  title,
  description,
  items,
  total,
  loading,
  error,
  onRetry,
  search,
  onSearchChange,
  confirmLabel,
  onConfirm,
  emptyText,
  note,
}: TaskPickerDialogProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setSelected(new Set());
  }, [open]);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const rows = items ?? [];
  const allSelected = rows.length > 0 && rows.every((t) => selected.has(t.id));
  const points = rows.filter((t) => selected.has(t.id)).reduce((n, t) => n + (t.storyPoints ?? 0), 0);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm([...selected]);
      onOpenChange(false);
    } catch (e) {
      toast.error("Couldn't add the tasks", { description: apiErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <Input
          leading={<Search />}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search by title or key (e.g. WEB-12)"
          aria-label="Search tasks"
          autoFocus
        />
        <div className="min-h-48">
          {error && !items ? (
            <ErrorState error={error} onRetry={onRetry} compact />
          ) : loading && !items ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState compact title={search ? 'No matching tasks' : emptyText} />
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <label className="flex items-center gap-3 border-b bg-subtle/60 px-3 py-2 text-xs font-medium text-muted-foreground">
                <Checkbox
                  checked={allSelected ? true : selected.size ? 'indeterminate' : false}
                  onCheckedChange={(c) =>
                    setSelected(c === true ? new Set(rows.map((t) => t.id)) : new Set())
                  }
                  aria-label="Select all tasks"
                />
                {total !== undefined && total > rows.length
                  ? `Showing ${rows.length} of ${total} — refine the search to see more`
                  : pluralize(rows.length, 'task')}
              </label>
              <ul className="max-h-[45vh] divide-y overflow-y-auto">
                {rows.map((t) => (
                  <li key={t.id}>
                    <label
                      className={cn(
                        'flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-accent/50',
                        selected.has(t.id) && 'bg-primary-soft/40',
                      )}
                    >
                      <Checkbox
                        checked={selected.has(t.id)}
                        onCheckedChange={(c) => toggle(t.id, c === true)}
                        aria-label={`${t.key}: ${t.title}`}
                      />
                      <TaskTypeIcon type={t.type} withTooltip={false} />
                      <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                        {t.key}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{t.title}</span>
                        {note?.(t) && (
                          <span className="block truncate text-xs text-muted-foreground">{note(t)}</span>
                        )}
                      </span>
                      <span className="hidden sm:inline-flex">
                        <TaskStatusBadge status={t.status} />
                      </span>
                      <PriorityIcon priority={t.priority} />
                      <Points value={t.storyPoints} />
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {selected.size
              ? `${pluralize(selected.size, 'task')} · ${points} pts selected`
              : 'Nothing selected'}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void confirm()} disabled={!selected.size} loading={busy}>
              {confirmLabel(selected.size)}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AddSprintTasksDialog({
  sprint,
  open,
  onOpenChange,
}: {
  sprint: SprintDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 250);
  const backlog = useSprintBacklog(
    { projectId: sprint.projectId, status: PLANNABLE_TASK_STATUSES.join(','), q: q || undefined, limit: 200 },
    open,
  );
  const add = useAddSprintTasks();
  useEffect(() => {
    if (open) setSearch('');
  }, [open]);
  return (
    <TaskPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Add tasks to ${sprint.name}`}
      description={
        sprint.status === 'ACTIVE'
          ? 'Adding work to an active sprint changes its scope; backlog items move to To do.'
          : 'Open work from the backlog, by priority.'
      }
      items={backlog.data?.items}
      total={backlog.data?.total}
      loading={backlog.isLoading}
      error={backlog.error}
      onRetry={() => void backlog.refetch()}
      search={search}
      onSearchChange={setSearch}
      emptyText="The backlog has no open work"
      confirmLabel={(n) => (n ? `Add ${pluralize(n, 'task')}` : 'Add tasks')}
      onConfirm={async (taskIds) => {
        await add.mutateAsync({ sprintId: sprint.id, taskIds });
        toast.success(`${pluralize(taskIds.length, 'task')} added to ${sprint.name}`);
      }}
      note={(t) => (t.sprint ? `Last in ${t.sprint.name}` : null)}
    />
  );
}

export function AddReleaseTasksDialog({
  release,
  open,
  onOpenChange,
}: {
  release: ReleaseDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 250);
  const candidates = useReleaseCandidates(release.id, q, open);
  const add = useAddReleaseTasks(release.id);
  useEffect(() => {
    if (open) setSearch('');
  }, [open]);
  return (
    <TaskPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Add tasks to ${release.name}`}
      description={`Tasks of ${release.project.code} that haven't shipped yet. Done work appears first.`}
      items={candidates.data?.items}
      total={candidates.data?.total}
      loading={candidates.isLoading}
      error={candidates.error}
      onRetry={() => void candidates.refetch()}
      search={search}
      onSearchChange={setSearch}
      emptyText="Every task is already in a release"
      confirmLabel={(n) => (n ? `Add ${pluralize(n, 'task')}` : 'Add tasks')}
      onConfirm={async (taskIds) => {
        await add.mutateAsync(taskIds);
        toast.success(`${pluralize(taskIds.length, 'task')} added to ${release.name}`);
      }}
      note={(t) => (t.release ? `In ${t.release.name} — will move to this release` : null)}
    />
  );
}
