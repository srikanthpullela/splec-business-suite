import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CircleCheck, Ellipsis, Flag, Pencil, Plus, Trash } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import { MILESTONE_STATUSES, createMilestoneSchema, enumLabel, type MilestoneDto, type ProjectDetailDto } from '@splec/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { useCreateMilestone, useDeleteMilestone, useProjectMilestones, useUpdateMilestone } from '../api';
import { ProgressBar } from './shared';

type In = z.input<typeof createMilestoneSchema>;
type Out = z.output<typeof createMilestoneSchema>;

export function MilestonesTab({ project }: { project: ProjectDetailDto }) {
  const { can } = useAuth();
  const canManage = project.canManage && can('milestones.manage');
  const q = useProjectMilestones(project.id);
  const update = useUpdateMilestone();
  const del = useDeleteMilestone();
  const [editing, setEditing] = useState<MilestoneDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<MilestoneDto | null>(null);

  const complete = (m: MilestoneDto) =>
    update.mutate(
      { id: m.id, status: 'COMPLETED' },
      { onSuccess: () => toast.success(`“${m.name}” completed`), onError: (e) => toast.error("Couldn't complete the milestone", { description: apiErrorMessage(e) }) },
    );

  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">Key delivery checkpoints{project.billingType === 'MILESTONE' ? ' and billing amounts' : ''}.</p>
        {canManage && (
          <Button onClick={() => setEditing('new')}>
            <Plus /> Add milestone
          </Button>
        )}
      </div>
      {!q.data ? (
        <Skeleton className="h-40 w-full" />
      ) : q.data.length === 0 ? (
        <Card>
          <EmptyState icon={Flag} title="No milestones yet" description="Break the project into checkpoints to track progress and bill by milestone." />
        </Card>
      ) : (
        <Card className="divide-y overflow-hidden p-0">
          {q.data.map((m) => (
            <div key={m.id} className={cn('flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center', m.overdue && 'bg-destructive/4')}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn('font-medium', m.status === 'COMPLETED' && 'text-muted-foreground line-through')}>{m.name}</span>
                  <StatusBadge status={m.overdue && m.status !== 'MISSED' ? 'OVERDUE' : m.status} label={m.overdue && m.status !== 'MISSED' ? 'Overdue' : undefined} />
                </div>
                {m.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{m.description}</p>}
              </div>
              <div className="flex items-center gap-4 text-sm">
                <span className="flex w-28 items-center gap-2" title={`${m.taskCounts.done}/${m.taskCounts.total} linked tasks done`}>
                  <ProgressBar value={m.taskCounts.total ? (m.taskCounts.done / m.taskCounts.total) * 100 : 0} className="w-16" />
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {m.taskCounts.done}/{m.taskCounts.total}
                  </span>
                </span>
                <span className={cn('w-24 tabular-nums', m.overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>{m.dueDate ? formatDate(m.dueDate) : 'No date'}</span>
                <span className="w-28 text-right tabular-nums">{m.amount ? formatCurrency(m.amount, project.currency) : '—'}</span>
                {canManage && (
                  <span className="flex items-center gap-1">
                    {m.status !== 'COMPLETED' && (
                      <Button size="sm" variant="outline" onClick={() => complete(m)} disabled={update.isPending}>
                        <CircleCheck /> Complete
                      </Button>
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${m.name}`}>
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing(m)}>
                          <Pencil /> Edit
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(m)}>
                          <Trash /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </span>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}
      <MilestoneDialog projectId={project.id} currency={project.currency} milestone={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        destructive
        title={`Delete “${deleting?.name}”?`}
        description="Linked tasks stay in the project but are unlinked from this milestone."
        confirmLabel="Delete milestone"
        onConfirm={() =>
          deleting &&
          del
            .mutateAsync(deleting.id)
            .then(() => toast.success('Milestone deleted'))
            .catch((e) => toast.error("Couldn't delete the milestone", { description: apiErrorMessage(e) }))
        }
      />
    </div>
  );
}

function MilestoneDialog({ projectId, currency, milestone, onClose }: { projectId: string; currency: string; milestone: MilestoneDto | 'new' | null; onClose: () => void }) {
  const create = useCreateMilestone(projectId);
  const update = useUpdateMilestone();
  const existing = milestone && milestone !== 'new' ? milestone : null;
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(createMilestoneSchema) });
  useEffect(() => {
    if (milestone)
      reset(
        existing
          ? { name: existing.name, description: existing.description, dueDate: existing.dueDate, status: existing.status, amount: existing.amount === null ? null : Number(existing.amount) }
          : { name: '', status: 'PENDING', amount: null },
      );
  }, [milestone, existing, reset]);

  const submit = handleSubmit(async (v) => {
    try {
      if (existing) await update.mutateAsync({ id: existing.id, ...v });
      else await create.mutateAsync(v);
      toast.success(existing ? 'Milestone updated' : 'Milestone added');
      onClose();
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error("Couldn't save the milestone", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={!!milestone} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>{existing ? 'Edit milestone' : 'Add milestone'}</DialogTitle>
            <DialogDescription>Completing a milestone notifies the team{currency ? ' and can trigger milestone billing' : ''}.</DialogDescription>
          </DialogHeader>
          <FormField label="Name" required error={errors.name?.message}>
            <Input autoFocus placeholder="e.g. Design sign-off" {...register('name')} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Due date" error={errors.dueDate?.message}>
              <Input type="date" {...register('dueDate')} />
            </FormField>
            <FormField label={`Amount (${currency})`} error={errors.amount?.message}>
              <Input type="number" min={0} step="0.01" {...register('amount', { setValueAs: (v) => (v === '' ? null : v) })} />
            </FormField>
            <FormField label="Status" error={errors.status?.message}>
              <Select {...register('status')} options={enumOptions(MILESTONE_STATUSES, enumLabel)} />
            </FormField>
          </div>
          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={3} {...register('description')} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {existing ? 'Save' : 'Add milestone'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
