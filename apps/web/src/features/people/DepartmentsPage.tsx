import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Ellipsis, Network, Pencil, Plus, Trash, Users } from 'lucide-react';
import { departmentSchema, type DepartmentDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { pluralize } from '@/lib/utils';
import { useDeleteDepartment, useDepartments, useEmployeeOptions, useSaveDepartment } from './api';

export default function DepartmentsPage() {
  const { can } = useAuth();
  const canManage = can('departments.manage');
  const q = useDepartments();
  const [sp, setSp] = useSearchParams();
  const [editing, setEditing] = useState<DepartmentDto | 'new' | null>(sp.get('new') === '1' && canManage ? 'new' : null);
  const [deleting, setDeleting] = useState<DepartmentDto | null>(null);
  const remove = useDeleteDepartment();

  const closeEditor = () => {
    setEditing(null);
    if (sp.get('new')) setSp((p) => (p.delete('new'), p), { replace: true });
  };

  const total = q.data?.reduce((n, d) => n + d.memberCount, 0) ?? 0;

  return (
    <>
      <PageHeader
        title="Departments"
        description="Group people into teams with a department head."
        meta={q.data && q.data.length > 0 && <Badge variant="neutral">{pluralize(q.data.length, 'department')}</Badge>}
        actions={
          canManage && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> New department
            </Button>
          )
        }
      />

      {q.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={q.refetch} />
      ) : !q.data?.length ? (
        <Card>
          <EmptyState
            icon={Network}
            title="No departments yet"
            description="Create departments like Engineering, Design or Sales to organise your team and filter reports."
            action={canManage && <Button onClick={() => setEditing('new')}><Plus /> New department</Button>}
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {q.data.map((d) => (
              <Card key={d.id} className="flex flex-col gap-4 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate font-semibold">{d.name}</h2>
                      {d.code && <Badge variant="outline">{d.code}</Badge>}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{d.description || 'No description'}</p>
                  </div>
                  {canManage && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${d.name}`}>
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing(d)}>
                          <Pencil /> Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(d)}>
                          <Trash /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
                <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
                  {d.head ? (
                    <div className="flex min-w-0 items-center gap-2">
                      <Avatar name={d.head.name} src={d.head.avatarUrl} seed={d.head.userId} size="sm" />
                      <div className="min-w-0 text-xs">
                        <div className="truncate font-medium">{d.head.name}</div>
                        <div className="text-muted-foreground">Head</div>
                      </div>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">No head assigned</span>
                  )}
                  <Link
                    to={`/people/employees?departmentId=${d.id}`}
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    <Users className="size-3.5" /> {pluralize(d.memberCount, 'member')}
                  </Link>
                </div>
              </Card>
            ))}
          </div>
          <p className="mt-4 text-xs text-muted-foreground">{pluralize(total, 'active member')} assigned to departments.</p>
        </>
      )}

      {canManage && <DepartmentDialog department={editing} onClose={closeEditor} />}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name}?`}
        description={
          deleting && deleting.memberCount > 0
            ? `${pluralize(deleting.memberCount, 'person', 'people')} will no longer belong to a department. Pending invitations for it will also lose the department.`
            : 'This department will be removed.'
        }
        confirmLabel="Delete"
        destructive
        onConfirm={() =>
          remove
            .mutateAsync(deleting!.id)
            .then(() => toast.success('Department deleted'))
            .catch((err) => {
              toast.error("Couldn't delete department", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
    </>
  );
}

type In = z.input<typeof departmentSchema>;
type Out = z.output<typeof departmentSchema>;

function DepartmentDialog({ department, onClose }: { department: DepartmentDto | 'new' | null; onClose: () => void }) {
  const open = department !== null;
  const existing = department && department !== 'new' ? department : null;
  const people = useEmployeeOptions(open);
  const save = useSaveDepartment();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(departmentSchema) });

  useEffect(() => {
    if (open) {
      reset({
        name: existing?.name ?? '',
        code: existing?.code ?? '',
        description: existing?.description ?? '',
        headId: existing?.head?.membershipId ?? '',
      });
    }
  }, [open, existing, reset]);

  const onSubmit = handleSubmit((body) =>
    save
      .mutateAsync({ id: existing?.id, body })
      .then((d) => {
        toast.success(existing ? 'Department updated' : `${d.name} created`);
        onClose();
      })
      .catch((err) => {
        if (isApiError(err) && err.code === 'DUPLICATE_NAME') return setError('name', { type: 'server', message: err.message });
        if (!applyApiErrors(err, setError)) toast.error("Couldn't save department", { description: apiErrorMessage(err) });
      }),
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{existing ? `Edit ${existing.name}` : 'New department'}</DialogTitle>
          <DialogDescription>Departments help filter people, workload and reports.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <FormField label="Name" required error={errors.name?.message}>
              <Input autoFocus placeholder="e.g. Engineering" {...register('name')} />
            </FormField>
            <FormField label="Code" error={errors.code?.message}>
              <Input placeholder="ENG" className="uppercase" {...register('code')} />
            </FormField>
          </div>
          <FormField label="Department head" error={errors.headId?.message}>
            <Select
              placeholder={people.isLoading ? 'Loading people…' : 'No head'}
              options={(people.data ?? []).map((p) => ({ value: p.membershipId, label: p.designation ? `${p.name} — ${p.designation}` : p.name }))}
              {...register('headId')}
            />
          </FormField>
          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={3} placeholder="What does this team do?" {...register('description')} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {existing ? 'Save changes' : 'Create department'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
