import { useEffect, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Building, MapPin, Pencil, Plus, Star, Trash } from 'lucide-react';
import { branchSchema, gstStateName, INDIAN_STATES, type BranchDto } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { pluralize } from '@/lib/utils';
import { useBranches, useDeleteBranch, useSaveBranch } from '@/features/people/api';

export const STATE_OPTIONS = INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }));

export function BranchesTab({ canManage }: { canManage: boolean }) {
  const q = useBranches();
  const [editing, setEditing] = useState<BranchDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BranchDto | null>(null);
  const remove = useDeleteBranch();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Offices and registered places of business. Each can carry its own GSTIN.</p>
        {canManage && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus /> Add branch
          </Button>
        )}
      </div>
      <DataTable<BranchDto>
        label="Branches"
        data={q.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={q.refetch}
        getRowId={(b) => b.id}
        onRowClick={canManage ? (b) => setEditing(b) : undefined}
        emptyState={
          <EmptyState
            icon={Building}
            compact
            title="No branches yet"
            description="Add your head office and any other locations."
            action={canManage && <Button size="sm" onClick={() => setEditing('new')}><Plus /> Add branch</Button>}
          />
        }
        columns={[
          {
            id: 'name',
            header: 'Branch',
            cell: (b) => (
              <div className="flex items-center gap-2 font-medium">
                {b.name}
                {b.isHeadOffice && (
                  <Badge variant="primary">
                    <Star className="size-3" /> Head office
                  </Badge>
                )}
              </div>
            ),
          },
          {
            id: 'location',
            header: 'Location',
            cell: (b) => (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <MapPin className="size-3.5" />
                {[b.city, b.state, b.country].filter(Boolean).join(', ') || '—'}
              </span>
            ),
          },
          { id: 'gstin', header: 'GSTIN', hideOnMobile: true, cell: (b) => <span className="font-mono text-xs">{b.gstin ?? '—'}</span> },
          { id: 'people', header: 'People', hideOnMobile: true, align: 'right', cell: (b) => pluralize(b.employeeCount, 'person', 'people') },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (b) =>
              canManage && (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button size="icon-sm" variant="ghost" aria-label={`Edit ${b.name}`} onClick={() => setEditing(b)}>
                    <Pencil />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete ${b.name}`} className="text-destructive" onClick={() => setDeleting(b)}>
                    <Trash />
                  </Button>
                </div>
              ),
          },
        ]}
      />
      {canManage && <BranchDialog branch={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name}?`}
        description={deleting && deleting.employeeCount > 0 ? `${pluralize(deleting.employeeCount, 'person', 'people')} will no longer be assigned to a branch.` : 'This branch will be removed.'}
        confirmLabel="Delete"
        destructive
        onConfirm={() =>
          remove
            .mutateAsync(deleting!.id)
            .then(() => toast.success('Branch deleted'))
            .catch((err) => {
              toast.error("Couldn't delete branch", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
    </div>
  );
}

type In = z.input<typeof branchSchema>;
type Out = z.output<typeof branchSchema>;

function BranchDialog({ branch, onClose }: { branch: BranchDto | 'new' | null; onClose: () => void }) {
  const open = branch !== null;
  const existing = branch && branch !== 'new' ? branch : null;
  const save = useSaveBranch();
  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(branchSchema) });

  useEffect(() => {
    if (open) {
      reset({
        name: existing?.name ?? '',
        isHeadOffice: existing?.isHeadOffice ?? false,
        addressLine1: existing?.addressLine1 ?? '',
        city: existing?.city ?? '',
        stateCode: existing?.stateCode ?? '',
        postalCode: existing?.postalCode ?? '',
        country: existing?.country ?? 'IN',
        gstin: existing?.gstin ?? '',
      });
    }
  }, [open, existing, reset]);

  const gstin = watch('gstin');
  useEffect(() => {
    const code = typeof gstin === 'string' ? gstin.trim().slice(0, 2) : '';
    if (/^\d{2}$/.test(code) && gstStateName(code)) setValue('stateCode', code, { shouldDirty: true });
  }, [gstin, setValue]);

  const onSubmit = handleSubmit((body) =>
    save
      .mutateAsync({ id: existing?.id, body })
      .then(() => {
        toast.success(existing ? 'Branch updated' : 'Branch added');
        onClose();
      })
      .catch((err) => {
        if (isApiError(err) && err.code === 'DUPLICATE_NAME') return setError('name', { type: 'server', message: err.message });
        if (!applyApiErrors(err, setError)) toast.error("Couldn't save branch", { description: apiErrorMessage(err) });
      }),
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{existing ? `Edit ${existing.name}` : 'Add branch'}</DialogTitle>
          <DialogDescription>The GST state is filled in automatically from the GSTIN.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Name" required error={errors.name?.message}>
              <Input autoFocus placeholder="e.g. Bengaluru HQ" {...register('name')} />
            </FormField>
            <FormField label="GSTIN" error={errors.gstin?.message}>
              <Input placeholder="29ABCDE1234F1Z5" className="font-mono uppercase" maxLength={15} {...register('gstin')} />
            </FormField>
            <FormField label="Address" error={errors.addressLine1?.message} className="sm:col-span-2">
              <Input {...register('addressLine1')} />
            </FormField>
            <FormField label="City" error={errors.city?.message}>
              <Input {...register('city')} />
            </FormField>
            <FormField label="State" error={errors.stateCode?.message}>
              <Select placeholder="Select state" options={STATE_OPTIONS} {...register('stateCode')} />
            </FormField>
            <FormField label="Postal code" error={errors.postalCode?.message}>
              <Input inputMode="numeric" {...register('postalCode')} />
            </FormField>
            <FormField label="Country" error={errors.country?.message}>
              <Input maxLength={2} className="uppercase" {...register('country')} />
            </FormField>
          </div>
          <Controller
            control={control}
            name="isHeadOffice"
            render={({ field }) => (
              <label className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <span>
                  <span className="block text-sm font-medium">Head office</span>
                  <span className="block text-xs text-muted-foreground">Only one branch can be the head office.</span>
                </span>
                <Switch checked={!!field.value} onCheckedChange={field.onChange} />
              </label>
            )}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {existing ? 'Save changes' : 'Add branch'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

