import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { createInvitationSchema, type CreateInvitationResponse } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Alert } from '@/components/ui/alert';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useCreateInvitation, useDepartments, useRoles } from './api';
import { InviteLinkResult } from './components';

type In = z.input<typeof createInvitationSchema>;
type Out = z.output<typeof createInvitationSchema>;

export function InviteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const roles = useRoles(open);
  const departments = useDepartments(open);
  const create = useCreateInvitation();
  const [result, setResult] = useState<CreateInvitationResponse | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);

  const roleOptions = useMemo(
    () => (roles.data ?? []).filter((r) => r.key !== 'owner').map((r) => ({ value: r.id, label: r.key === 'client' ? `${r.name} (portal only)` : r.name })),
    [roles.data],
  );
  const defaultRoleId = roles.data?.find((r) => r.key === 'employee')?.id ?? '';

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({
    resolver: zodResolver(createInvitationSchema),
    values: { email: '', roleId: defaultRoleId, departmentId: '', designation: '' },
    resetOptions: { keepDirtyValues: true },
  });

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setTimeout(() => {
        setResult(null);
        setPlanError(null);
        reset();
      }, 200);
    }
  };

  const onSubmit = handleSubmit((values) =>
    create
      .mutateAsync(values)
      .then((res) => {
        setResult(res);
        setPlanError(null);
        toast.success('Invitation created');
      })
      .catch((err) => {
        if (isApiError(err) && err.code === 'PLAN_LIMIT') return setPlanError(err.message);
        if (isApiError(err) && (err.code === 'ALREADY_MEMBER' || err.code === 'INVITATION_PENDING')) {
          return setError('email', { type: 'server', message: err.message });
        }
        if (!applyApiErrors(err, setError)) toast.error("Couldn't send invitation", { description: apiErrorMessage(err) });
      }),
  );

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{result ? 'Invitation ready' : 'Invite people'}</DialogTitle>
          <DialogDescription>
            {result
              ? 'They’ll create an account (or sign in) and join your company with the selected role.'
              : 'Send a secure, single-use invitation link. It expires after 7 days.'}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <>
            <InviteLinkResult email={result.invitation.email} inviteUrl={result.inviteUrl} emailSent={result.emailSent} />
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setResult(null);
                  reset();
                }}
              >
                Invite another
              </Button>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            {planError && (
              <Alert variant="warning" title="Plan limit reached">
                {planError}
              </Alert>
            )}
            {roles.isError && <Alert variant="danger">{apiErrorMessage(roles.error)}</Alert>}
            <FormField label="Email" required error={errors.email?.message}>
              <Input type="email" autoComplete="off" placeholder="name@company.com" autoFocus {...register('email')} />
            </FormField>
            <FormField label="Role" required error={errors.roleId?.message} description="Owner can't be assigned by invitation.">
              <Select options={roleOptions} placeholder={roles.isLoading ? 'Loading roles…' : 'Select a role'} {...register('roleId')} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Department" error={errors.departmentId?.message}>
                <Select
                  options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
                  placeholder="No department"
                  {...register('departmentId')}
                />
              </FormField>
              <FormField label="Designation" error={errors.designation?.message}>
                <Input placeholder="e.g. Frontend Engineer" {...register('designation')} />
              </FormField>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={isSubmitting}>
                Create invitation
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
