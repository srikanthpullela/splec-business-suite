import { useCallback, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Activity, Link as LinkIcon, MessageSquare, Pencil, Plus, Trash, X } from 'lucide-react';
import { toast } from 'sonner';
import { enumLabel, type TaskActivityDto, type TaskCommentDto, type TaskDetailDto, type TaskRef, type UpdateTaskInput } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Kbd, modKey } from '@/components/ui/kbd';
import { Select } from '@/components/ui/select';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue } from '@/lib/hooks';
import { cn, formatDate, formatDateTime, formatRelative } from '@/lib/utils';
import { useMemberOptions, useProjectMilestones, withMembers } from '@/features/projects/api';
import {
  useAddComment,
  useAddDependency,
  useCreateTask,
  useDeleteComment,
  useDeleteTask,
  useRemoveDependency,
  useTask,
  useTaskActivity,
  useTaskAttachments,
  useTaskComments,
  useTasks,
  useUpdateComment,
  useUpdateTask,
} from '../api';
import { STATUS_LABEL, TaskStatusBadge, TaskTypeIcon, parseLabels, priorityOptions, severityOptions, statusOptions, typeOptions } from './meta';
import { TaskClientVisibility } from '../slots/TaskClientVisibility';
import { TaskDevelopmentPanel } from '../slots/TaskDevelopmentPanel';
import { TaskTimePanel } from '../slots/TaskTimePanel';
import { AttachmentsField } from '@/features/attachments/components/AttachmentsField';

/** URL-synced drawer state: `?task=<id>` opens the drawer anywhere it is mounted. */
export function useTaskDrawer() {
  const [sp, setSp] = useSearchParams();
  const taskId = sp.get('task');
  const open = useCallback(
    (id: string) =>
      setSp((p) => {
        const n = new URLSearchParams(p);
        n.set('task', id);
        return n;
      }),
    [setSp],
  );
  const close = useCallback(
    () =>
      setSp((p) => {
        const n = new URLSearchParams(p);
        n.delete('task');
        return n;
      }),
    [setSp],
  );
  return { taskId, open, close };
}

/** Task detail drawer. Mount once per page; open with `useTaskDrawer().open(id)` or `?task=<id>`. */
export function TaskDrawer() {
  const { taskId, close, open } = useTaskDrawer();
  return (
    <Sheet open={!!taskId} onOpenChange={(o) => !o && close()}>
      <SheetContent size="xl" aria-describedby={undefined}>
        {taskId && <TaskDrawerContent key={taskId} id={taskId} onClose={close} onOpenTask={open} />}
      </SheetContent>
    </Sheet>
  );
}

function TaskDrawerContent({ id, onClose, onOpenTask }: { id: string; onClose: () => void; onOpenTask: (id: string) => void }) {
  const q = useTask(id);
  if (q.isLoading)
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading task</SheetTitle>
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-2 h-6 w-3/4" />
        </SheetHeader>
        <SheetBody className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </SheetBody>
      </>
    );
  if (!q.data)
    return (
      <>
        <SheetHeader>
          <SheetTitle>Task unavailable</SheetTitle>
        </SheetHeader>
        <SheetBody>
          {isApiError(q.error) && q.error.status === 404 ? (
            <EmptyState title="Task not found" description="It may have been deleted, or you don't have access to it." compact />
          ) : (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
          )}
        </SheetBody>
      </>
    );
  return <TaskDetail task={q.data} onClose={onClose} onOpenTask={onOpenTask} />;
}

function TaskDetail({ task, onClose, onOpenTask }: { task: TaskDetailDto; onClose: () => void; onOpenTask: (id: string) => void }) {
  const { can } = useAuth();
  const canEdit = can('tasks.update');
  const update = useUpdateTask(task.id);
  const del = useDeleteTask();
  const files = useTaskAttachments(task.id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isBug = task.type === 'BUG' || task.type === 'SUPPORT';

  const save = (patch: UpdateTaskInput, success?: string) =>
    update.mutate(patch, {
      onSuccess: () => success && toast.success(success),
      onError: (e) => toast.error("Couldn't save the change", { description: apiErrorMessage(e) }),
    });

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <TaskTypeIcon type={task.type} />
          <button
            type="button"
            className="font-mono hover:text-foreground"
            title="Copy link"
            onClick={() => {
              void navigator.clipboard?.writeText(`${window.location.origin}/tasks?task=${task.id}`);
              toast.success(`Link to ${task.key} copied`);
            }}
          >
            {task.key}
          </button>
          <span aria-hidden>·</span>
          <Link to={`/projects/${task.project.id}`} className="hover:text-foreground hover:underline">
            {task.project.name}
          </Link>
          {task.parent && (
            <>
              <span aria-hidden>·</span>
              <button type="button" className="hover:text-foreground hover:underline" onClick={() => onOpenTask(task.parent!.id)}>
                Subtask of {task.parent.key}
              </button>
            </>
          )}
        </div>
        <SheetTitle asChild>
          <div>
            <EditableTitle key={`${task.id}-${task.title}`} value={task.title} disabled={!canEdit} onSave={(title) => save({ title })} />
          </div>
        </SheetTitle>
        <SheetDescription className="sr-only">Task details, comments and history</SheetDescription>
      </SheetHeader>

      <SheetBody className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_250px]">
        <div className="min-w-0 space-y-6">
          <Section title="Description">
            <EditableText key={`d-${task.updatedAt}`} value={task.description} placeholder="Add a description…" disabled={!canEdit} onSave={(description) => save({ description })} />
          </Section>
          {isBug && (
            <Section title="Steps to reproduce">
              <EditableText key={`r-${task.updatedAt}`} value={task.reproSteps} placeholder="Add reproduction steps…" disabled={!canEdit} onSave={(reproSteps) => save({ reproSteps })} />
            </Section>
          )}
          <Section title={task.attachments.length ? `Attachments (${task.attachments.length})` : 'Attachments'}>
            <AttachmentsField
              attachments={task.attachments}
              target={{ taskId: task.id }}
              canAdd={can('tasks.update') || can('tasks.comment')}
              onAdded={files.added}
              onRemoved={files.removed}
              emptyText="No screenshots or files."
            />
          </Section>
          <Subtasks task={task} onOpenTask={onOpenTask} />
          <Dependencies task={task} onOpenTask={onOpenTask} canEdit={canEdit} />
          <TaskTimePanel taskId={task.id} projectId={task.project.id} />
          <TaskDevelopmentPanel taskId={task.id} taskKey={task.key} />
          <TaskClientVisibility taskId={task.id} projectId={task.project.id} />
          <Tabs defaultValue="comments">
            <TabsList>
              <TabsTrigger value="comments">
                <MessageSquare /> Comments {task.commentCount > 0 && <span className="tabular-nums text-muted-foreground">{task.commentCount}</span>}
              </TabsTrigger>
              <TabsTrigger value="activity">
                <Activity /> History
              </TabsTrigger>
            </TabsList>
            <TabsContent value="comments">
              <Comments taskId={task.id} />
            </TabsContent>
            <TabsContent value="activity">
              <ActivityList taskId={task.id} />
            </TabsContent>
          </Tabs>
        </div>

        <aside className="space-y-3 lg:border-l lg:pl-5" aria-label="Task details">
          <Sidebar task={task} canEdit={canEdit} save={save} />
          <dl className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
            <div>Created {formatDateTime(task.createdAt)}</div>
            <div>Updated {formatRelative(task.updatedAt)}</div>
            {task.completedAt && <div>Completed {formatDateTime(task.completedAt)}</div>}
          </dl>
        </aside>
      </SheetBody>

      <SheetFooter className="justify-between">
        {can('tasks.delete') ? (
          <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>
            <Trash /> Delete
          </Button>
        ) : (
          <span />
        )}
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </SheetFooter>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        destructive
        title={`Delete ${task.key}?`}
        description={task.subtaskCount ? `This also deletes its ${task.subtaskCount} subtasks.` : 'The task will be removed from boards and lists.'}
        confirmLabel="Delete task"
        onConfirm={async () => {
          try {
            await del.mutateAsync(task.id);
            toast.success(`${task.key} deleted`);
            onClose();
          } catch (e) {
            toast.error("Couldn't delete the task", { description: apiErrorMessage(e) });
          }
        }}
      />
    </>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function EditableTitle({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const commit = () => {
    const v = draft.trim();
    if (!v) return setDraft(value);
    if (v !== value) onSave(v);
  };
  return (
    <input
      aria-label="Title"
      value={draft}
      disabled={disabled}
      maxLength={300}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(value);
          e.stopPropagation();
        }
      }}
      className="w-full rounded-md bg-transparent px-1 py-0.5 -mx-1 text-lg font-semibold leading-snug outline-none hover:bg-accent/60 focus:bg-background focus:ring-2 focus:ring-ring disabled:hover:bg-transparent"
    />
  );
}

function EditableText({ value, placeholder, disabled, onSave }: { value: string | null; placeholder: string; disabled: boolean; onSave: (v: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  if (editing)
    return (
      <div className="space-y-2">
        <Textarea
          autoFocus
          rows={6}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              onSave(draft.trim() || null);
              setEditing(false);
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditing(false);
              setDraft(value ?? '');
            }
          }}
        />
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => {
              onSave(draft.trim() || null);
              setEditing(false);
            }}
          >
            Save
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setEditing(false);
              setDraft(value ?? '');
            }}
          >
            Cancel
          </Button>
          <span className="ml-auto text-xs text-muted-foreground">
            <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd> to save
          </span>
        </div>
      </div>
    );
  if (!value)
    return disabled ? (
      <p className="text-sm text-muted-foreground">—</p>
    ) : (
      <button type="button" onClick={() => setEditing(true)} className="w-full rounded-lg border border-dashed px-3 py-3 text-left text-sm text-muted-foreground hover:bg-accent/50">
        {placeholder}
      </button>
    );
  return (
    <div className="group relative">
      <div className="whitespace-pre-wrap break-words rounded-lg text-sm leading-relaxed">{value}</div>
      {!disabled && (
        <Button size="icon-sm" variant="ghost" className="absolute -top-1 right-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100" aria-label="Edit" onClick={() => setEditing(true)}>
          <Pencil />
        </Button>
      )}
    </div>
  );
}

// ───────────── Sidebar fields ─────────────

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

const compact = 'h-8 text-sm';

function Sidebar({ task, canEdit, save }: { task: TaskDetailDto; canEdit: boolean; save: (p: UpdateTaskInput, success?: string) => void }) {
  const members = useMemberOptions();
  const memberOpts = withMembers(members.options, task.assignee, task.reporter).map((m) => ({ value: m.membershipId, label: m.name }));
  const milestones = useProjectMilestones(task.projectId);
  const epics = useTasks({ projectId: task.projectId, type: 'EPIC', page: 1, pageSize: 100, sort: '-createdAt' }, task.type !== 'EPIC');
  const isBug = task.type === 'BUG' || task.type === 'SUPPORT';
  const k = task.updatedAt;
  const num = (v: string) => (v.trim() === '' ? null : Number(v));

  return (
    <div className="space-y-2.5">
      <Field label="Status">
        <Select className={compact} value={task.status} disabled={!canEdit} options={statusOptions} onChange={(e) => save({ status: e.target.value as TaskDetailDto['status'] }, `Moved to ${STATUS_LABEL[e.target.value as TaskDetailDto['status']]}`)} />
      </Field>
      <Field label="Assignee">
        <Select className={compact} value={task.assignee?.membershipId ?? ''} disabled={!canEdit} placeholder="Unassigned" options={memberOpts} onChange={(e) => save({ assigneeId: e.target.value || null })} />
      </Field>
      <Field label="Reporter">
        <Select className={compact} value={task.reporter?.membershipId ?? ''} disabled={!canEdit} placeholder="—" options={memberOpts} onChange={(e) => save({ reporterId: e.target.value || null })} />
      </Field>
      <Field label="Priority">
        <Select className={compact} value={task.priority} disabled={!canEdit} options={priorityOptions} onChange={(e) => save({ priority: e.target.value as TaskDetailDto['priority'] })} />
      </Field>
      <Field label="Type">
        <Select className={compact} value={task.type} disabled={!canEdit} options={typeOptions} onChange={(e) => save({ type: e.target.value as TaskDetailDto['type'] })} />
      </Field>
      {isBug && (
        <>
          <Field label="Severity">
            <Select className={compact} value={task.severity ?? ''} disabled={!canEdit} placeholder="—" options={severityOptions} onChange={(e) => save({ severity: (e.target.value || null) as TaskDetailDto['severity'] })} />
          </Field>
          <Field label="Environment">
            <Input key={`env-${k}`} className={compact} defaultValue={task.environment ?? ''} disabled={!canEdit} onBlur={(e) => e.target.value.trim() !== (task.environment ?? '') && save({ environment: e.target.value.trim() || null })} />
          </Field>
        </>
      )}
      <Field label="Milestone">
        <Select
          className={compact}
          value={task.milestone?.id ?? ''}
          disabled={!canEdit}
          placeholder="None"
          options={(milestones.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
          onChange={(e) => save({ milestoneId: e.target.value || null })}
        />
      </Field>
      {task.type !== 'EPIC' && (
        <Field label="Epic">
          <Select
            className={compact}
            value={task.epic?.id ?? ''}
            disabled={!canEdit}
            placeholder="None"
            options={withRef((epics.data?.items ?? []).filter((t) => t.id !== task.id), task.epic).map((t) => ({ value: t.id, label: `${t.key} · ${t.title}` }))}
            onChange={(e) => save({ epicId: e.target.value || null })}
          />
        </Field>
      )}
      <Field label="Start">
        <Input key={`s-${k}`} type="date" className={compact} defaultValue={task.startDate ?? ''} disabled={!canEdit} onBlur={(e) => e.target.value !== (task.startDate ?? '') && save({ startDate: e.target.value || null })} />
      </Field>
      <Field label="Due">
        <Input
          key={`due-${k}`}
          type="date"
          className={cn(compact, task.overdue && 'text-destructive')}
          defaultValue={task.dueDate ?? ''}
          disabled={!canEdit}
          onBlur={(e) => e.target.value !== (task.dueDate ?? '') && save({ dueDate: e.target.value || null })}
        />
      </Field>
      <Field label="Story points">
        <Input key={`sp-${k}`} type="number" min={0} className={compact} defaultValue={task.storyPoints ?? ''} disabled={!canEdit} onBlur={(e) => num(e.target.value) !== task.storyPoints && save({ storyPoints: num(e.target.value) })} />
      </Field>
      <Field label="Estimate (h)">
        <Input
          key={`est-${k}`}
          type="number"
          min={0}
          step="0.25"
          className={compact}
          defaultValue={task.estimateHours ? Number(task.estimateHours) : ''}
          disabled={!canEdit}
          onBlur={(e) => num(e.target.value) !== (task.estimateHours === null ? null : Number(task.estimateHours)) && save({ estimateHours: num(e.target.value) })}
        />
      </Field>
      <Field label="Logged (h)">
        {/* Computed from time entries (Time Tracking) — log time instead of editing it here. */}
        <Input
          key={`act-${k}`}
          type="number"
          className={compact}
          value={task.actualHours ? Number(task.actualHours) : ''}
          placeholder="—"
          readOnly
          disabled
          title="Calculated from logged time"
          aria-describedby={undefined}
        />
      </Field>
      <Field label="Labels">
        <Input
          key={`l-${k}`}
          className={compact}
          placeholder="comma, separated"
          defaultValue={task.labels.join(', ')}
          disabled={!canEdit}
          onBlur={(e) => {
            const next = parseLabels(e.target.value);
            if (next.join(',') !== task.labels.join(',')) save({ labels: next });
          }}
        />
      </Field>
    </div>
  );
}

function withRef<T extends { id: string }>(list: T[], ref: (TaskRef & Partial<T>) | null): (T | TaskRef)[] {
  return ref && !list.some((t) => t.id === ref.id) ? [ref, ...list] : list;
}

// ───────────── Subtasks & dependencies ─────────────

function TaskRefRow({ task, onOpen, action }: { task: TaskRef; onOpen: () => void; action?: ReactNode }) {
  return (
    <li className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent/60">
      <TaskTypeIcon type={task.type} />
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm">
        <span className={cn('font-mono text-xs text-muted-foreground', task.status === 'DONE' && 'line-through')}>{task.key}</span>
        <span className="truncate">{task.title}</span>
      </button>
      {task.assignee && <Avatar name={task.assignee.name} src={task.assignee.avatarUrl} size="xs" />}
      <TaskStatusBadge status={task.status} />
      {action}
    </li>
  );
}

function Subtasks({ task, onOpenTask }: { task: TaskDetailDto; onOpenTask: (id: string) => void }) {
  const { can } = useAuth();
  const create = useCreateTask();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const done = task.subtasks.filter((s) => s.status === 'DONE').length;
  if (task.subtasks.length === 0 && !can('tasks.create')) return null;
  const submit = () => {
    const t = title.trim();
    if (!t) return setAdding(false);
    create.mutate(
      { projectId: task.projectId, parentId: task.id, title: t, type: 'TASK', status: 'TODO', priority: task.priority, labels: [] },
      {
        onSuccess: (s) => {
          toast.success(`${s.key} added`);
          setTitle('');
        },
        onError: (e) => toast.error("Couldn't add the subtask", { description: apiErrorMessage(e) }),
      },
    );
  };
  return (
    <Section
      title={`Subtasks${task.subtasks.length ? ` · ${done}/${task.subtasks.length}` : ''}`}
      action={
        can('tasks.create') && !adding ? (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <Plus /> Add
          </Button>
        ) : undefined
      }
    >
      {task.subtasks.length > 0 && (
        <>
          <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full bg-success transition-all" style={{ width: `${(done / task.subtasks.length) * 100}%` }} />
          </div>
          <ul className="-mx-2">
            {task.subtasks.map((s) => (
              <TaskRefRow key={s.id} task={s} onOpen={() => onOpenTask(s.id)} />
            ))}
          </ul>
        </>
      )}
      {adding && (
        <Input
          autoFocus
          value={title}
          disabled={create.isPending}
          placeholder="Subtask title — Enter to add, Esc to close"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => !title.trim() && setAdding(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setAdding(false);
              setTitle('');
            }
          }}
        />
      )}
      {task.subtasks.length === 0 && !adding && <p className="text-sm text-muted-foreground">No subtasks.</p>}
    </Section>
  );
}

function Dependencies({ task, onOpenTask, canEdit }: { task: TaskDetailDto; onOpenTask: (id: string) => void; canEdit: boolean }) {
  const add = useAddDependency(task.id);
  const remove = useRemoveDependency(task.id);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 250);
  const results = useTasks({ q, page: 1, pageSize: 6 }, adding && q.length > 0);
  const taken = new Set([task.id, ...task.dependsOn.map((d) => d.id)]);
  if (!canEdit && task.dependsOn.length === 0 && task.blocks.length === 0) return null;
  return (
    <Section
      title="Dependencies"
      action={
        canEdit && !adding ? (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <LinkIcon /> Link
          </Button>
        ) : undefined
      }
    >
      {adding && (
        <div className="space-y-1 rounded-lg border p-2">
          <div className="flex items-center gap-2">
            <Input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Blocked by… search key (e.g. WR-12) or title" className={compact} />
            <Button size="icon-sm" variant="ghost" aria-label="Cancel" onClick={() => (setAdding(false), setSearch(''))}>
              <X />
            </Button>
          </div>
          {q && (
            <ul className="max-h-48 overflow-y-auto">
              {(results.data?.items ?? [])
                .filter((t) => !taken.has(t.id))
                .map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                      onClick={() =>
                        add.mutate(t.id, {
                          onSuccess: () => {
                            toast.success(`${task.key} is now blocked by ${t.key}`);
                            setAdding(false);
                            setSearch('');
                          },
                          onError: (e) => toast.error("Couldn't link the task", { description: apiErrorMessage(e) }),
                        })
                      }
                    >
                      <TaskTypeIcon type={t.type} withTooltip={false} />
                      <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{t.key}</span>
                      <span className="truncate">{t.title}</span>
                    </button>
                  </li>
                ))}
              {results.data && results.data.items.filter((t) => !taken.has(t.id)).length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">No matching tasks</li>}
            </ul>
          )}
        </div>
      )}
      {task.dependsOn.length > 0 && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Blocked by</p>
          <ul className="-mx-2">
            {task.dependsOn.map((d) => (
              <TaskRefRow
                key={d.id}
                task={d}
                onOpen={() => onOpenTask(d.id)}
                action={
                  canEdit && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove dependency on ${d.key}`}
                      onClick={() => remove.mutate(d.id, { onError: (e) => toast.error("Couldn't remove the dependency", { description: apiErrorMessage(e) }) })}
                    >
                      <X />
                    </Button>
                  )
                }
              />
            ))}
          </ul>
        </div>
      )}
      {task.blocks.length > 0 && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Blocks</p>
          <ul className="-mx-2">
            {task.blocks.map((d) => (
              <TaskRefRow key={d.id} task={d} onOpen={() => onOpenTask(d.id)} />
            ))}
          </ul>
        </div>
      )}
      {task.dependsOn.length === 0 && task.blocks.length === 0 && !adding && <p className="text-sm text-muted-foreground">No dependencies.</p>}
    </Section>
  );
}

// ───────────── Comments ─────────────

function Comments({ taskId }: { taskId: string }) {
  const { can, session } = useAuth();
  const q = useTaskComments(taskId);
  const add = useAddComment(taskId);
  const [body, setBody] = useState('');
  const submit = () => {
    const b = body.trim();
    if (!b) return;
    add.mutate(b, { onSuccess: () => setBody(''), onError: (e) => toast.error("Couldn't post the comment", { description: apiErrorMessage(e) }) });
  };
  return (
    <div className="space-y-4">
      {q.isLoading && <Skeleton className="h-16 w-full" />}
      {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />}
      {q.data?.length === 0 && <p className="text-sm text-muted-foreground">No comments yet. Start the discussion.</p>}
      <ul className="space-y-4">
        {q.data?.map((c) => (
          <CommentItem key={c.id} taskId={taskId} comment={c} />
        ))}
      </ul>
      {can('tasks.comment') && (
        <div className="flex gap-3">
          <Avatar name={session ? `${session.user.firstName} ${session.user.lastName}` : null} src={session?.user.avatarUrl} size="sm" />
          <div className="flex-1 space-y-2">
            <Textarea
              rows={3}
              value={body}
              aria-label="Add a comment"
              placeholder="Add a comment…"
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
              }}
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">
                <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd> to send
              </span>
              <Button size="sm" onClick={submit} loading={add.isPending} disabled={!body.trim()}>
                Comment
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CommentItem({ taskId, comment }: { taskId: string; comment: TaskCommentDto }) {
  const update = useUpdateComment(taskId);
  const del = useDeleteComment(taskId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="flex gap-3">
      <Avatar name={comment.author?.name ?? 'Former member'} src={comment.author?.avatarUrl} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium">{comment.author?.name ?? 'Former member'}</span>
          <span className="text-xs text-muted-foreground" title={formatDateTime(comment.createdAt)}>
            {formatRelative(comment.createdAt)}
            {comment.editedAt && ' · edited'}
          </span>
          {comment.isMine && !editing && (
            <span className="ml-auto flex gap-1">
              <Button size="sm" variant="link" className="h-auto p-0 text-xs" onClick={() => setEditing(true)}>
                Edit
              </Button>
              <Button size="sm" variant="link" className="h-auto p-0 text-xs text-destructive" onClick={() => setConfirm(true)}>
                Delete
              </Button>
            </span>
          )}
        </div>
        {editing ? (
          <div className="mt-1 space-y-2">
            <Textarea rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
            <div className="flex gap-2">
              <Button
                size="sm"
                loading={update.isPending}
                disabled={!draft.trim()}
                onClick={() =>
                  update.mutate(
                    { id: comment.id, body: draft.trim() },
                    { onSuccess: () => setEditing(false), onError: (e) => toast.error("Couldn't update the comment", { description: apiErrorMessage(e) }) },
                  )
                }
              >
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => (setEditing(false), setDraft(comment.body))}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed">{comment.body}</p>
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        title="Delete comment?"
        confirmLabel="Delete"
        onConfirm={() => del.mutateAsync(comment.id).catch((e) => toast.error("Couldn't delete the comment", { description: apiErrorMessage(e) }))}
      />
    </li>
  );
}

// ───────────── Activity ─────────────

const FIELD_LABELS: Record<string, string> = {
  title: 'title',
  description: 'description',
  type: 'type',
  priority: 'priority',
  severity: 'severity',
  reporter: 'reporter',
  parent: 'parent',
  epic: 'epic',
  milestone: 'milestone',
  startDate: 'start date',
  dueDate: 'due date',
  estimateHours: 'estimate',
  actualHours: 'logged time',
  storyPoints: 'story points',
  labels: 'labels',
  reproSteps: 'repro steps',
  environment: 'environment',
};

function fmtValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return 'none';
  if (Array.isArray(v)) return v.join(', ');
  if ((field === 'startDate' || field === 'dueDate') && typeof v === 'string') return formatDate(v);
  if (typeof v === 'string' && /^[A-Z_]+$/.test(v)) return enumLabel(v);
  return String(v);
}

function describe(a: TaskActivityDto): ReactNode {
  const d = (a.data ?? {}) as Record<string, unknown>;
  switch (a.type) {
    case 'CREATED':
      return 'created the task';
    case 'STATUS_CHANGED':
      return (
        <>
          moved it from <b className="font-medium">{STATUS_LABEL[d.from as TaskDetailDto['status']] ?? String(d.from)}</b> to{' '}
          <b className="font-medium">{STATUS_LABEL[d.to as TaskDetailDto['status']] ?? String(d.to)}</b>
        </>
      );
    case 'ASSIGNED':
      return d.toName ? (
        <>
          assigned it to <b className="font-medium">{String(d.toName)}</b>
        </>
      ) : (
        'unassigned the task'
      );
    case 'COMMENTED':
      return <>commented: “{String(d.excerpt ?? '')}”</>;
    case 'DEPENDENCY_ADDED':
      return <>marked it as blocked by {String(d.key)}</>;
    case 'DEPENDENCY_REMOVED':
      return <>removed the dependency on {String(d.key)}</>;
    case 'ATTACHMENT_ADDED':
      return (
        <>
          attached <b className="font-medium">{String(d.fileName ?? 'a file')}</b>
        </>
      );
    case 'ATTACHMENT_REMOVED':
      return (
        <>
          removed the attachment <b className="font-medium">{String(d.fileName ?? '')}</b>
        </>
      );
    case 'COMMIT_LINKED':
      return (
        <>
          linked commit <code className="font-mono text-xs">{String(d.shortSha ?? '')}</code>
          {d.repo ? <> in {String(d.repo)}</> : null}: “{String(d.message ?? '')}”
        </>
      );
    case 'UPDATED': {
      const changes = (d.changes ?? {}) as Record<string, { from?: unknown; to?: unknown; changed?: boolean }>;
      const parts = Object.entries(changes).map(([field, c]) =>
        c.changed ? (
          <span key={field}>updated the {FIELD_LABELS[field] ?? field}</span>
        ) : (
          <span key={field}>
            changed {FIELD_LABELS[field] ?? field} from <b className="font-medium">{fmtValue(field, c.from)}</b> to <b className="font-medium">{fmtValue(field, c.to)}</b>
          </span>
        ),
      );
      return parts.reduce<ReactNode[]>((acc, p, i) => (i ? [...acc, '; ', p] : [p]), []);
    }
    default:
      return enumLabel(a.type).toLowerCase();
  }
}

function ActivityList({ taskId }: { taskId: string }) {
  const q = useTaskActivity(taskId);
  if (q.isLoading) return <Skeleton className="h-24 w-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />;
  if (!q.data?.length) return <p className="text-sm text-muted-foreground">No history yet.</p>;
  return (
    <ol className="relative space-y-3 border-l pl-4">
      {q.data.map((a) => (
        <li key={a.id} className="relative text-sm">
          <span aria-hidden className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-muted-foreground/50" />
          <span className="font-medium">{a.actor?.name ?? 'Someone'}</span> <span className="text-muted-foreground">{describe(a)}</span>
          <div className="text-xs text-muted-foreground" title={formatDateTime(a.createdAt)}>
            {formatRelative(a.createdAt)}
          </div>
        </li>
      ))}
    </ol>
  );
}
