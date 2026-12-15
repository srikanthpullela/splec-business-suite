import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { createTaskSchema, type AttachmentDto, type TaskDetailDto, type TaskStatus, type TaskType } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { AttachmentsField } from '@/features/attachments/components/AttachmentsField';
import { useMemberOptions, useProjectOptions } from '@/features/projects/api';
import { useCreateTask } from '../api';
import { emptyToNull, parseLabels, priorityOptions, severityOptions, statusOptions, typeOptions } from './meta';

type In = z.input<typeof createTaskSchema>;
type Out = z.output<typeof createTaskSchema>;

export interface TaskFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-selected project (hides the project picker when `lockProject`). */
  projectId?: string;
  sprintId?: string;
  lockProject?: boolean;
  defaultType?: TaskType;
  defaultStatus?: TaskStatus;
  parentId?: string;
  /** "bug" mode = "Report a bug" wording with bug fields up front. */
  mode?: 'task' | 'bug';
  onCreated?: (task: TaskDetailDto) => void;
}

export function TaskFormDialog({ open, onOpenChange, projectId, sprintId, lockProject, defaultType, defaultStatus, parentId, mode = 'task', onCreated }: TaskFormDialogProps) {
  const create = useCreateTask();
  const projects = useProjectOptions(open && !lockProject);
  const members = useMemberOptions();
  const [labels, setLabels] = useState('');
  const [files, setFiles] = useState<AttachmentDto[]>([]);
  const [uploading, setUploading] = useState(false);
  const defaults: In = {
    projectId: projectId ?? '',
    sprintId,
    title: '',
    type: defaultType ?? (mode === 'bug' ? 'BUG' : 'TASK'),
    status: defaultStatus ?? 'TODO',
    priority: mode === 'bug' ? 'HIGH' : 'MEDIUM',
    severity: mode === 'bug' ? 'MAJOR' : null,
    parentId: parentId ?? null,
    labels: [],
  };
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(createTaskSchema), defaultValues: defaults });

  useEffect(() => {
    if (open) {
      reset(defaults);
      setLabels('');
      setFiles([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId, sprintId, defaultType, defaultStatus, parentId, mode]);

  const type = watch('type');
  const isBug = type === 'BUG' || type === 'SUPPORT';

  const onSubmit = handleSubmit(async (values) => {
    try {
      const task = await create.mutateAsync({
        ...values,
        labels: parseLabels(labels),
        severity: isBug ? values.severity : null,
        attachmentIds: files.map((f) => f.id),
      });
      toast.success(`${task.key} created`, { description: task.title });
      onOpenChange(false);
      onCreated?.(task);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error(mode === 'bug' ? "Couldn't report the bug" : "Couldn't create the task", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>{mode === 'bug' ? 'Report a bug' : parentId ? 'New subtask' : 'New task'}</DialogTitle>
            <DialogDescription>{mode === 'bug' ? 'Capture what went wrong so the team can reproduce and fix it.' : 'Add work to a project. You can refine details later.'}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4 sm:grid-cols-2">
            {!lockProject && (
              <FormField label="Project" required error={errors.projectId?.message} className="sm:col-span-2">
                <Select
                  {...register('projectId')}
                  placeholder={projects.isLoading ? 'Loading projects…' : 'Select a project'}
                  options={(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                />
              </FormField>
            )}
            <FormField label="Title" required error={errors.title?.message} className="sm:col-span-2">
              <Input autoFocus placeholder={mode === 'bug' ? 'e.g. Checkout fails with UPI on Safari' : 'What needs to be done?'} {...register('title')} />
            </FormField>
            <FormField label="Type" error={errors.type?.message}>
              <Select {...register('type')} options={typeOptions} />
            </FormField>
            <FormField label="Priority" error={errors.priority?.message}>
              <Select {...register('priority')} options={priorityOptions} />
            </FormField>
            {isBug && (
              <FormField label="Severity" error={errors.severity?.message}>
                <Select {...register('severity', { setValueAs: emptyToNull })} options={severityOptions} />
              </FormField>
            )}
            <FormField label="Status" error={errors.status?.message}>
              <Select {...register('status')} options={statusOptions} />
            </FormField>
            <FormField
              label="Assignee"
              error={errors.assigneeId?.message}
              description={members.degraded ? 'Team directory unavailable — only you can be selected.' : 'Emailed at their secondary email, if set. Unassigned tickets email you instead.'}
            >
              <Select {...register('assigneeId', { setValueAs: emptyToNull })} placeholder="Unassigned" options={members.options.map((m) => ({ value: m.membershipId, label: m.name }))} />
            </FormField>
            <FormField label="Due date" error={errors.dueDate?.message}>
              <Input type="date" {...register('dueDate')} />
            </FormField>
            {isBug && (
              <FormField label="Environment" error={errors.environment?.message}>
                <Input placeholder="e.g. Production · Chrome 131 · Android 15" {...register('environment')} />
              </FormField>
            )}
            {!isBug && (
              <>
                <FormField label="Story points" error={errors.storyPoints?.message}>
                  <Input type="number" min={0} inputMode="numeric" {...register('storyPoints', { setValueAs: emptyToNull })} />
                </FormField>
                <FormField label="Estimate (hours)" error={errors.estimateHours?.message}>
                  <Input type="number" min={0} step="0.25" inputMode="decimal" {...register('estimateHours', { setValueAs: emptyToNull })} />
                </FormField>
              </>
            )}
            {isBug && (
              <FormField label="Steps to reproduce" error={errors.reproSteps?.message} className="sm:col-span-2">
                <Textarea rows={4} placeholder={'1. Go to …\n2. Click …\n3. Expected … but got …'} {...register('reproSteps')} />
              </FormField>
            )}
            <FormField label="Description" error={errors.description?.message} className="sm:col-span-2" description="Markdown supported.">
              <Textarea rows={4} {...register('description')} />
            </FormField>
            <div className="space-y-1.5 sm:col-span-2">
              <p className="text-sm font-medium">Screenshots and files</p>
              <AttachmentsField
                attachments={files}
                canAdd
                onAdded={(a) => setFiles((list) => [...list, a])}
                onRemoved={(id) => setFiles((list) => list.filter((f) => f.id !== id))}
                onUploadingChange={setUploading}
              />
            </div>
            <FormField label="Labels" className="sm:col-span-2" description="Comma separated, e.g. frontend, payments">
              <Input value={labels} onChange={(e) => setLabels(e.target.value)} />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={uploading}>
              {mode === 'bug' ? 'Report bug' : 'Create task'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
