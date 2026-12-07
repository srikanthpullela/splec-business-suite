import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { ArrowLeft, Clock, FolderKanban, Info, ListChecks, Lock, ShieldCheck, UserCheck, UserX, X } from 'lucide-react';
import {
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_TYPES,
  enumLabel,
  updateEmployeeSchema,
  type EmployeeDetailDto,
  type WorkloadDto,
} from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorState } from '@/components/ui/error-state';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useAuth, useSession } from '@/lib/auth';
import { formatCurrency, formatDate, formatRelative } from '@/lib/utils';
import {
  useBranches,
  useDeactivateEmployee,
  useDepartments,
  useEmployee,
  useEmployeeOptions,
  useReactivateEmployee,
  useRoles,
  useUpdateEmployee,
} from './api';
import { UtilizationBar } from './components';

export default function EmployeeDetailPage() {
  const { membershipId } = useParams<{ membershipId: string }>();
  const q = useEmployee(membershipId);
  useBreadcrumb(q.data?.name);

  if (q.isLoading) return <DetailSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={q.refetch} />;
  return <EmployeeDetail employee={q.data} />;
}

function DetailSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Skeleton className="size-14 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-[480px] rounded-xl lg:col-span-2" />
        <Skeleton className="h-[320px] rounded-xl" />
      </div>
    </div>
  );
}

function EmployeeDetail({ employee: e }: { employee: EmployeeDetailDto }) {
  const { can } = useAuth();
  const session = useSession();
  const isSelf = session.membership?.id === e.membershipId;
  const deactivate = useDeactivateEmployee(e.membershipId);
  const reactivate = useReactivateEmployee(e.membershipId);
  const [confirm, setConfirm] = useState<'deactivate' | 'reactivate' | null>(null);
  const canToggle = can('employees.deactivate') && !isSelf && !e.isOwner;

  return (
    <div className="space-y-6">
      <Link to="/people/employees" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> All employees
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={e.name} src={e.avatarUrl} seed={e.userId} size="xl" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-semibold tracking-tight">{e.name}</h1>
              <Badge variant={e.isOwner ? 'primary' : 'secondary'}>{e.role.name}</Badge>
              <StatusBadge status={e.status} label={e.status === 'SUSPENDED' ? 'Deactivated' : 'Active'} />
              {e.employmentStatus !== 'ACTIVE' && <StatusBadge status={e.employmentStatus} dot={false} />}
              {isSelf && <Badge variant="outline">You</Badge>}
            </div>
            <p className="truncate text-sm text-muted-foreground">
              {[e.designation, e.department?.name, e.email].filter(Boolean).join(' · ')}
            </p>
            <p className="text-xs text-muted-foreground">
              {e.employeeCode && <>{e.employeeCode} · </>}Joined {formatDate(e.joiningDate ?? e.joinedAt)}
              {e.lastActiveAt && <> · Last active {formatRelative(e.lastActiveAt)}</>}
            </p>
          </div>
        </div>
        {canToggle && (
          <div className="flex gap-2">
            {e.status === 'ACTIVE' ? (
              <Button variant="outline" className="text-destructive" onClick={() => setConfirm('deactivate')}>
                <UserX /> Deactivate
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setConfirm('reactivate')}>
                <UserCheck /> Reactivate
              </Button>
            )}
          </div>
        )}
      </header>

      {e.status === 'SUSPENDED' && (
        <Alert variant="warning" title="This person is deactivated">
          They can't sign in to this company. Their history, tasks and records are kept.
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <ProfileForm employee={e} readOnly={!can('employees.update')} />
        </div>
        <div className="space-y-6">
          <WorkloadCard workload={e.workload} />
          <RoleCard employee={e} isSelf={isSelf} />
        </div>
      </div>

      <ConfirmDialog
        open={confirm === 'deactivate'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Deactivate ${e.name}?`}
        description="They will lose access to this company immediately. Their tasks, comments and records stay intact and you can reactivate them later."
        confirmLabel="Deactivate"
        destructive
        onConfirm={() =>
          deactivate
            .mutateAsync({})
            .then(() => toast.success(`${e.name} has been deactivated`))
            .catch((err) => {
              toast.error("Couldn't deactivate", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
      <ConfirmDialog
        open={confirm === 'reactivate'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Reactivate ${e.name}?`}
        description="They'll regain access with their current role. This uses one seat on your plan."
        confirmLabel="Reactivate"
        onConfirm={() =>
          reactivate
            .mutateAsync()
            .then(() => toast.success(`${e.name} has been reactivated`))
            .catch((err) => {
              toast.error("Couldn't reactivate", { description: apiErrorMessage(err) });
              throw err;
            })
        }
      />
    </div>
  );
}

// ───────────── Profile form ─────────────

type In = z.input<typeof updateEmployeeSchema>;
type Out = z.output<typeof updateEmployeeSchema>;

function toFormValues(e: EmployeeDetailDto): In {
  return {
    employeeCode: e.employeeCode ?? '',
    designation: e.designation ?? '',
    departmentId: e.department?.id ?? '',
    branchId: e.branch?.id ?? '',
    reportingManagerId: e.reportingManager?.membershipId ?? '',
    employmentType: e.employmentType,
    employmentStatus: e.employmentStatus,
    joiningDate: e.joiningDate ?? '',
    exitDate: e.exitDate ?? '',
    phone: e.phone ?? '',
    skills: e.skills,
    experienceYears: e.experienceYears ?? '',
    weeklyCapacityHours: e.weeklyCapacityHours,
    costRatePerHour: e.costRatePerHour ?? '',
    billableRatePerHour: e.billableRatePerHour ?? '',
  };
}

function ProfileForm({ employee: e, readOnly }: { employee: EmployeeDetailDto; readOnly: boolean }) {
  const session = useSession();
  const update = useUpdateEmployee(e.membershipId);
  const departments = useDepartments();
  const branches = useBranches();
  const people = useEmployeeOptions();
  const defaults = useMemo(() => toFormValues(e), [e]);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(updateEmployeeSchema), defaultValues: defaults });
  useEffect(() => reset(defaults), [defaults, reset]);

  const onSubmit = handleSubmit((values) => {
    const body = { ...values };
    if (!e.ratesVisible) {
      delete body.costRatePerHour;
      delete body.billableRatePerHour;
    }
    if (!values.employeeCode) delete body.employeeCode;
    return update
      .mutateAsync(body as In)
      .then(() => toast.success('Profile saved'))
      .catch((err) => {
        if (!applyApiErrors(err, setError)) toast.error("Couldn't save profile", { description: apiErrorMessage(err) });
      });
  });

  const managerOptions = (people.data ?? []).filter((p) => p.membershipId !== e.membershipId).map((p) => ({ value: p.membershipId, label: p.name }));
  if (e.reportingManager && !managerOptions.some((o) => o.value === e.reportingManager!.membershipId)) {
    managerOptions.unshift({ value: e.reportingManager.membershipId, label: `${e.reportingManager.name} (inactive)` });
  }
  const currency = session.tenant?.currency ?? 'INR';

  return (
    <Card>
      <form onSubmit={onSubmit} noValidate>
        <CardHeader>
          <CardTitle>Employment profile</CardTitle>
          <CardDescription>{readOnly ? 'You can view this profile but not edit it.' : 'Changes are recorded in the audit log.'}</CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={readOnly || isSubmitting} className="grid gap-4 sm:grid-cols-2">
            <FormField label="Employee code" error={errors.employeeCode?.message} description="Leave blank to keep the generated code.">
              <Input placeholder="EMP-001" {...register('employeeCode')} />
            </FormField>
            <FormField label="Designation" error={errors.designation?.message}>
              <Input placeholder="e.g. Senior Engineer" {...register('designation')} />
            </FormField>
            <FormField label="Department" error={errors.departmentId?.message}>
              <Select placeholder="No department" options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))} {...register('departmentId')} />
            </FormField>
            <FormField label="Branch" error={errors.branchId?.message}>
              <Select placeholder="No branch" options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))} {...register('branchId')} />
            </FormField>
            <FormField label="Reporting manager" error={errors.reportingManagerId?.message}>
              <Select placeholder="None" options={managerOptions} {...register('reportingManagerId')} />
            </FormField>
            <FormField label="Phone" error={errors.phone?.message}>
              <Input type="tel" autoComplete="off" placeholder="+91 98xxxxxxx" {...register('phone')} />
            </FormField>
            <FormField label="Employment type" error={errors.employmentType?.message}>
              <Select options={enumOptions(EMPLOYMENT_TYPES, enumLabel)} {...register('employmentType')} />
            </FormField>
            <FormField label="Employment status" error={errors.employmentStatus?.message} description="Separate from sign-in access.">
              <Select options={enumOptions(EMPLOYMENT_STATUSES, enumLabel)} {...register('employmentStatus')} />
            </FormField>
            <FormField label="Joining date" error={errors.joiningDate?.message}>
              <Input type="date" {...register('joiningDate')} />
            </FormField>
            <FormField label="Exit date" error={errors.exitDate?.message}>
              <Input type="date" {...register('exitDate')} />
            </FormField>
            <FormField label="Experience (years)" error={errors.experienceYears?.message}>
              <Input type="number" step="0.5" min={0} inputMode="decimal" {...register('experienceYears')} />
            </FormField>
            <FormField label="Weekly capacity (hours)" error={errors.weeklyCapacityHours?.message} description="Used for utilization.">
              <Input type="number" step="0.5" min={0} max={168} inputMode="decimal" {...register('weeklyCapacityHours')} />
            </FormField>
            {e.ratesVisible && (
              <>
                <FormField label={`Cost rate / hour (${currency})`} error={errors.costRatePerHour?.message} description="Internal cost — visible to managers only.">
                  <Input type="number" step="0.01" min={0} inputMode="decimal" {...register('costRatePerHour')} />
                </FormField>
                <FormField label={`Billable rate / hour (${currency})`} error={errors.billableRatePerHour?.message}>
                  <Input type="number" step="0.01" min={0} inputMode="decimal" {...register('billableRatePerHour')} />
                </FormField>
              </>
            )}
            <div className="sm:col-span-2">
              <Controller
                control={control}
                name="skills"
                render={({ field, fieldState }) => (
                  <FormField label="Skills" error={fieldState.error?.message} description="Press Enter or comma to add.">
                    <SkillsInput value={field.value ?? []} onChange={field.onChange} disabled={readOnly || isSubmitting} />
                  </FormField>
                )}
              />
            </div>
          </fieldset>
          {readOnly && e.ratesVisible && (e.costRatePerHour || e.billableRatePerHour) && (
            <p className="mt-4 text-sm text-muted-foreground">
              Rates: cost {formatCurrency(e.costRatePerHour, currency)} · billable {formatCurrency(e.billableRatePerHour, currency)} per hour
            </p>
          )}
        </CardContent>
        {!readOnly && (
          <CardFooter className="justify-end gap-2">
            <Button type="button" variant="outline" disabled={!isDirty || isSubmitting} onClick={() => reset(defaults)}>
              Discard
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
              Save changes
            </Button>
          </CardFooter>
        )}
      </form>
    </Card>
  );
}

function SkillsInput({ value, onChange, disabled, id }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean; id?: string }) {
  const [text, setText] = useState('');
  const add = () => {
    const items = text
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length) onChange([...new Set([...value, ...items])].slice(0, 50));
    setText('');
  };
  const onKey = (ev: KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === 'Enter' || ev.key === ',') {
      ev.preventDefault();
      add();
    } else if (ev.key === 'Backspace' && !text && value.length) {
      onChange(value.slice(0, -1));
    }
  };
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-input bg-background px-2 py-1.5 shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20">
      {value.map((s) => (
        <Badge key={s} variant="secondary" className="gap-1">
          {s}
          {!disabled && (
            <button type="button" aria-label={`Remove ${s}`} onClick={() => onChange(value.filter((x) => x !== s))} className="rounded hover:text-destructive">
              <X className="size-3" />
            </button>
          )}
        </Badge>
      ))}
      <input
        id={id}
        className="min-w-[8rem] flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
        placeholder={value.length ? '' : 'e.g. React, NestJS, UI design'}
        value={text}
        disabled={disabled}
        maxLength={40}
        onChange={(ev) => setText(ev.target.value)}
        onKeyDown={onKey}
        onBlur={add}
      />
    </div>
  );
}

// ───────────── Role ─────────────

function RoleCard({ employee: e, isSelf }: { employee: EmployeeDetailDto; isSelf: boolean }) {
  const { can } = useAuth();
  const canChange = can('employees.update') && can('roles.view');
  const roles = useRoles(canChange);
  const update = useUpdateEmployee(e.membershipId);
  const [roleId, setRoleId] = useState(e.role.id);
  useEffect(() => setRoleId(e.role.id), [e.role.id]);
  const locked = e.isOwner || isSelf;
  const selected = roles.data?.find((r) => r.id === roleId);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-muted-foreground" /> Role & access
        </CardTitle>
        <CardDescription>The role decides what {isSelf ? 'you' : e.name.split(' ')[0]} can see and do.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!canChange || locked ? (
          <>
            <Badge variant={e.isOwner ? 'primary' : 'secondary'}>{e.role.name}</Badge>
            {canChange && (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Lock className="mt-0.5 size-3.5 shrink-0" />
                {e.isOwner ? "The company owner's role can't be changed. Ownership transfer is a separate action." : "You can't change your own role."}
              </p>
            )}
          </>
        ) : (
          <>
            <Select
              aria-label="Role"
              value={roleId}
              onChange={(ev) => setRoleId(ev.target.value)}
              options={(roles.data ?? []).filter((r) => r.key !== 'owner').map((r) => ({ value: r.id, label: r.name }))}
            />
            {selected && <p className="text-xs text-muted-foreground">{selected.description ?? `${selected.permissions.length} permissions`}</p>}
            {roleId !== e.role.id && (
              <Button
                className="w-full"
                loading={update.isPending}
                onClick={() =>
                  update
                    .mutateAsync({ roleId })
                    .then(() => toast.success(`Role changed to ${selected?.name ?? 'new role'}`, { description: 'Takes effect on their next request.' }))
                    .catch((err) => toast.error("Couldn't change role", { description: apiErrorMessage(err) }))
                }
              >
                Change role
              </Button>
            )}
          </>
        )}
        {e.role.key === 'client' && <p className="text-xs text-muted-foreground">Client roles only access the client portal.</p>}
      </CardContent>
    </Card>
  );
}

// ───────────── Workload ─────────────

function WorkloadCard({ workload: w }: { workload: WorkloadDto }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ListChecks className="size-4 text-muted-foreground" /> Workload
        </CardTitle>
        <CardDescription>Assigned work across active projects.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="grid grid-cols-3 gap-2 text-center">
          <Metric label="Open" value={w.openTasks} />
          <Metric label="Overdue" value={w.overdueTasks} tone={w.overdueTasks > 0 ? 'text-destructive' : undefined} />
          <Metric label="Done (30d)" value={w.completedLast30Days} />
        </dl>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between text-sm">
            <span className="flex items-center gap-1.5 font-medium">
              <Clock className="size-3.5 text-muted-foreground" /> Utilization
            </span>
            <span className="tabular-nums text-muted-foreground">{w.utilizationPercent === null ? '—' : `${w.utilizationPercent}%`}</span>
          </div>
          <UtilizationBar percent={w.utilizationPercent} />
          <p className="text-xs text-muted-foreground">
            {w.estimatedOpenHours} h estimated open work vs {w.weeklyCapacityHours} h/week capacity
            {w.unestimatedOpenTasks > 0 && ` · ${w.unestimatedOpenTasks} open task${w.unestimatedOpenTasks === 1 ? '' : 's'} without an estimate`}
          </p>
        </div>

        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <FolderKanban className="size-3.5 text-muted-foreground" /> Active projects ({w.activeProjects.length})
          </p>
          {w.activeProjects.length === 0 ? (
            <p className="text-sm text-muted-foreground">Not on any active project.</p>
          ) : (
            <ul className="space-y-1">
              {w.activeProjects.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                  <Link to={`/projects/${p.id}`} className="truncate hover:underline">
                    <span className="text-muted-foreground">{p.code}</span> {p.name}
                  </Link>
                  <Badge variant="outline" className="shrink-0">
                    {enumLabel(p.role)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="flex items-start gap-2 rounded-lg bg-subtle p-3 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          {w.note}
        </p>
      </CardContent>
    </Card>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border bg-subtle/50 px-2 py-2.5">
      <dd className={`text-lg font-semibold tabular-nums ${tone ?? ''}`}>{value}</dd>
      <dt className="text-xs text-muted-foreground">{label}</dt>
    </div>
  );
}
