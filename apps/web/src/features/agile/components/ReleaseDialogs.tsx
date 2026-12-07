import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  createReleaseSchema,
  releaseActionSchema,
  updateReleaseSchema,
  type ReleaseDetailDto,
  type TaskRef,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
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
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { pluralize } from '@/lib/utils';
import { useProjectOptions } from '@/features/projects/api';
import { TaskStatusBadge, TaskTypeIcon } from '@/features/tasks/components/meta';
import { useCreateRelease, useReleaseAction, useUpdateRelease } from '../api';
import { Markdownish } from './Markdownish';

const STATUS_OPTIONS = [
  { value: 'PLANNED', label: 'Planned' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

// ───────────── Create ─────────────

type CreateIn = z.input<typeof createReleaseSchema>;
type CreateOut = z.output<typeof createReleaseSchema>;

export function CreateReleaseDialog({
  open,
  onOpenChange,
  projectId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId?: string;
  onCreated?: (release: ReleaseDetailDto) => void;
}) {
  const create = useCreateRelease();
  const projects = useProjectOptions(open);
  const defaults: CreateIn = {
    projectId: projectId ?? '',
    name: '',
    version: '',
    targetDate: '',
    description: '',
    status: 'PLANNED',
  };
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateIn, unknown, CreateOut>({
    resolver: zodResolver(createReleaseSchema),
    defaultValues: defaults,
  });

  useEffect(() => {
    if (open) reset(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      const release = await create.mutateAsync(values);
      toast.success(`${release.name} created`, { description: 'Add the tasks that will ship in it.' });
      onOpenChange(false);
      onCreated?.(release);
    } catch (e) {
      if (!applyApiErrors(e, setError)) {
        if (isApiError(e) && e.code === 'RELEASE_NAME_TAKEN')
          setError('name', { type: 'server', message: e.message });
        else toast.error("Couldn't create the release", { description: apiErrorMessage(e) });
      }
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>New release</DialogTitle>
            <DialogDescription>
              Group the work that ships together. A changelog is generated from its completed tasks.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4 sm:grid-cols-2">
            <FormField label="Project" required error={errors.projectId?.message} className="sm:col-span-2">
              <Select
                {...register('projectId')}
                placeholder={projects.isLoading ? 'Loading projects…' : 'Select a project'}
                options={(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
              />
            </FormField>
            <FormField label="Name" required error={errors.name?.message}>
              <Input autoFocus placeholder="e.g. Spring launch" {...register('name')} />
            </FormField>
            <FormField label="Version" error={errors.version?.message}>
              <Input placeholder="e.g. 2.4.0" {...register('version')} />
            </FormField>
            <FormField label="Target date" error={errors.targetDate?.message}>
              <Input type="date" {...register('targetDate')} />
            </FormField>
            <FormField label="Status" error={errors.status?.message}>
              <Select
                {...register('status')}
                options={STATUS_OPTIONS.filter((o) => o.value !== 'CANCELLED')}
              />
            </FormField>
            <FormField label="Description" error={errors.description?.message} className="sm:col-span-2">
              <Textarea rows={3} placeholder="What is this release about?" {...register('description')} />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Create release
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Edit ─────────────

type EditIn = z.input<typeof updateReleaseSchema>;
type EditOut = z.output<typeof updateReleaseSchema>;

export function EditReleaseDialog({
  release,
  open,
  onOpenChange,
}: {
  release: ReleaseDetailDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateRelease(release.id);
  const released = release.status === 'RELEASED';
  const defaults: EditIn = released
    ? { description: release.description ?? '', notes: release.notes ?? '' }
    : {
        name: release.name,
        version: release.version ?? '',
        targetDate: release.targetDate ?? '',
        status: release.status === 'RELEASED' ? undefined : release.status,
        description: release.description ?? '',
      };
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditIn, unknown, EditOut>({
    resolver: zodResolver(updateReleaseSchema),
    defaultValues: defaults,
  });

  useEffect(() => {
    if (open) reset(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, release.id, release.updatedAt]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      await update.mutateAsync(values);
      toast.success(`${release.name} updated`);
      onOpenChange(false);
    } catch (e) {
      if (!applyApiErrors(e, setError)) {
        if (isApiError(e) && e.code === 'RELEASE_NAME_TAKEN')
          setError('name', { type: 'server', message: e.message });
        else toast.error("Couldn't update the release", { description: apiErrorMessage(e) });
      }
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size={released ? 'lg' : 'md'}>
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>Edit {release.name}</DialogTitle>
            <DialogDescription>
              {released
                ? 'Released versions are locked; you can still polish the description and the published notes.'
                : 'Update the release details.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4 sm:grid-cols-2">
            {!released && (
              <>
                <FormField label="Name" required error={errors.name?.message}>
                  <Input autoFocus {...register('name')} />
                </FormField>
                <FormField label="Version" error={errors.version?.message}>
                  <Input placeholder="e.g. 2.4.0" {...register('version')} />
                </FormField>
                <FormField label="Target date" error={errors.targetDate?.message}>
                  <Input type="date" {...register('targetDate')} />
                </FormField>
                <FormField
                  label="Status"
                  error={errors.status?.message}
                  description="Releasing happens with the Release action."
                >
                  <Select {...register('status')} options={STATUS_OPTIONS} />
                </FormField>
              </>
            )}
            <FormField label="Description" error={errors.description?.message} className="sm:col-span-2">
              <Textarea rows={3} {...register('description')} />
            </FormField>
            {released && (
              <FormField
                label="Release notes"
                error={errors.notes?.message}
                description="Markdown: ## headings, - bullet lists, **bold**."
                className="sm:col-span-2"
              >
                <Textarea rows={12} className="font-mono text-xs" {...register('notes')} />
              </FormField>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Release ─────────────

type ActionIn = z.input<typeof releaseActionSchema>;
type ActionOut = z.output<typeof releaseActionSchema>;

export function ReleaseActionDialog({
  release,
  open,
  onOpenChange,
}: {
  release: ReleaseDetailDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const action = useReleaseAction(release.id);
  const [serverOpen, setServerOpen] = useState<{ count: number; tasks: TaskRef[] } | null>(null);
  const [view, setView] = useState('edit');
  const defaults: ActionIn = { notes: release.notes || release.changelog, force: false };
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ActionIn, unknown, ActionOut>({
    resolver: zodResolver(releaseActionSchema),
    defaultValues: defaults,
  });

  useEffect(() => {
    if (open) {
      reset(defaults);
      setServerOpen(null);
      setView('edit');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, release.id]);

  const openCount = serverOpen?.count ?? release.stats.totalTasks - release.stats.doneTasks;
  const openTasks = serverOpen?.tasks ?? release.openTasks;
  const force = watch('force') === true;
  const notes = watch('notes') ?? '';

  const onSubmit = handleSubmit(async (values) => {
    try {
      const done = await action.mutateAsync(values);
      toast.success(`${done.name}${done.version ? ` ${done.version}` : ''} released`, {
        description: done.openTasks.length
          ? `${pluralize(done.openTasks.length, 'unfinished task')} shipped as known gaps.`
          : 'Release notes are published on the release page.',
      });
      onOpenChange(false);
    } catch (e) {
      if (isApiError(e) && e.code === 'RELEASE_HAS_OPEN_TASKS') {
        const d = e.details as { openTaskCount?: number; openTasks?: TaskRef[] } | undefined;
        setServerOpen({ count: d?.openTaskCount ?? openCount, tasks: d?.openTasks ?? [] });
        toast.error('Some tasks are not done', { description: e.message });
      } else if (!applyApiErrors(e, setError))
        toast.error("Couldn't release", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-col gap-4">
          <DialogHeader>
            <DialogTitle>
              Release {release.name}
              {release.version ? ` · ${release.version}` : ''}
            </DialogTitle>
            <DialogDescription>
              Marks the version as shipped today and publishes the notes below. Released versions are locked.
            </DialogDescription>
          </DialogHeader>
          {openCount > 0 && (
            <Alert
              variant="warning"
              title={`${pluralize(openCount, 'task')} ${openCount === 1 ? "isn't" : "aren't"} done`}
            >
              <ul className="mt-1 space-y-1">
                {openTasks.slice(0, 6).map((t) => (
                  <li key={t.id} className="flex items-center gap-2 text-foreground">
                    <TaskTypeIcon type={t.type} withTooltip={false} />
                    <span className="font-mono text-xs text-muted-foreground">{t.key}</span>
                    <span className="truncate">{t.title}</span>
                    <TaskStatusBadge status={t.status} className="ml-auto" />
                  </li>
                ))}
                {openCount > Math.min(6, openTasks.length) && (
                  <li className="text-xs">…and {openCount - Math.min(6, openTasks.length)} more</li>
                )}
              </ul>
              <label className="mt-3 flex items-center gap-2 font-medium text-foreground">
                <Checkbox checked={force} onCheckedChange={(c) => setValue('force', c === true)} />
                Release anyway — unfinished tasks stay linked to this version
              </label>
            </Alert>
          )}
          <Tabs value={view} onValueChange={setView}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Release notes</span>
              <TabsList variant="pill" aria-label="Notes view">
                <TabsTrigger value="edit">Edit</TabsTrigger>
                <TabsTrigger value="preview">Preview</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="edit" className="pt-2">
              <FormField
                error={errors.notes?.message}
                description="Pre-filled from the generated changelog. Markdown: ## headings, - bullet lists, **bold**."
              >
                <Textarea
                  rows={12}
                  className="font-mono text-xs"
                  aria-label="Release notes"
                  {...register('notes')}
                />
              </FormField>
              {!!release.changelog && notes !== release.changelog && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="mt-1"
                  onClick={() => setValue('notes', release.changelog)}
                >
                  Reset to the generated changelog
                </Button>
              )}
            </TabsContent>
            <TabsContent value="preview" className="pt-2">
              <div className="max-h-80 overflow-y-auto rounded-lg border bg-subtle/40 p-4">
                {notes.trim() ? (
                  <Markdownish source={notes} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No notes — the release will be published without notes.
                  </p>
                )}
              </div>
            </TabsContent>
          </Tabs>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={openCount > 0 && !force}>
              {openCount > 0 ? 'Release anyway' : 'Release'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
