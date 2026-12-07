import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { z } from 'zod';
import { roleSchema, updateRoleSchema, type RoleDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useCreateRole, useUpdateRole } from '@/features/people/api';

const createRoleForm = roleSchema.omit({ permissions: true }).extend({ cloneFrom: z.string().optional() });
type CreateIn = z.input<typeof createRoleForm>;
type CreateOut = z.output<typeof createRoleForm>;

export function CreateRoleDialog({
  open,
  onOpenChange,
  roles,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: RoleDto[];
  onCreated: (role: RoleDto) => void;
}) {
  const create = useCreateRole();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateIn, unknown, CreateOut>({ resolver: zodResolver(createRoleForm), defaultValues: { name: '', description: '', cloneFrom: '' } });
  useEffect(() => {
    if (open) reset({ name: '', description: '', cloneFrom: '' });
  }, [open, reset]);

  const onSubmit = handleSubmit(({ cloneFrom, ...values }) => {
    const source = roles.find((r) => r.id === cloneFrom);
    const permissions = source?.permissions ?? [];
    return create
      .mutateAsync({ ...values, permissions })
      .then((role) => {
        toast.success(`Role “${role.name}” created`, { description: source ? `Started from ${source.name}.` : 'Now choose its permissions.' });
        onCreated(role);
        onOpenChange(false);
      })
      .catch((err) => {
        if (isApiError(err) && err.code === 'DUPLICATE_NAME') return setError('name', { type: 'server', message: err.message });
        if (!applyApiErrors(err, setError)) toast.error("Couldn't create role", { description: apiErrorMessage(err) });
      });
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>New custom role</DialogTitle>
          <DialogDescription>Create a role for a specific job, then fine-tune its permissions.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="Name" required error={errors.name?.message}>
            <Input autoFocus placeholder="e.g. QA Engineer" {...register('name')} />
          </FormField>
          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={2} placeholder="Who is this role for?" {...register('description')} />
          </FormField>
          <FormField label="Start from" description="Copies the permissions of an existing role. You can change them afterwards.">
            <Select
              placeholder="No permissions (blank role)"
              options={roles.filter((r) => r.key !== 'owner').map((r) => ({ value: r.id, label: `${r.name} (${r.permissions.length})` }))}
              {...register('cloneFrom')}
            />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Create role
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const editRoleForm = updateRoleSchema.pick({ name: true, description: true }).required({ name: true });
type EditIn = z.input<typeof editRoleForm>;
type EditOut = z.output<typeof editRoleForm>;

export function EditRoleDialog({ role, onClose }: { role: RoleDto | null; onClose: () => void }) {
  const update = useUpdateRole();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditIn, unknown, EditOut>({ resolver: zodResolver(editRoleForm) });
  useEffect(() => {
    if (role) reset({ name: role.name, description: role.description ?? '' });
  }, [role, reset]);

  const onSubmit = handleSubmit((body) =>
    update
      .mutateAsync({ id: role!.id, body })
      .then(() => {
        toast.success('Role updated');
        onClose();
      })
      .catch((err) => {
        if (isApiError(err) && err.code === 'DUPLICATE_NAME') return setError('name', { type: 'server', message: err.message });
        if (!applyApiErrors(err, setError)) toast.error("Couldn't update role", { description: apiErrorMessage(err) });
      }),
  );

  return (
    <Dialog open={!!role} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Edit role details</DialogTitle>
          <DialogDescription>Renaming doesn't change anyone's permissions.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="Name" required error={errors.name?.message}>
            <Input autoFocus {...register('name')} />
          </FormField>
          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={3} {...register('description')} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
