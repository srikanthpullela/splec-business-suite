import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { BILLING_TYPES, PRIORITIES, PROJECT_STATUSES, createProjectSchema, enumLabel, type ProjectDetailDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/lib/auth';
import { useClientOptions, useMemberOptions, withMembers } from '../api';

export type ProjectFormIn = z.input<typeof createProjectSchema>;
export type ProjectFormOut = z.output<typeof createProjectSchema>;

const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

export function projectDefaults(p?: ProjectDetailDto, managerId?: string): ProjectFormIn {
  if (!p) return { name: '', code: '', status: 'PLANNING', priority: 'MEDIUM', billingType: 'FIXED_PRICE', managerId: managerId ?? null, clientId: null, tags: [], clientPortalVisible: false };
  return {
    name: p.name,
    code: p.code,
    clientId: p.client?.id ?? null,
    managerId: p.manager?.membershipId ?? null,
    description: p.description,
    category: p.category,
    status: p.status,
    priority: p.priority,
    billingType: p.billingType,
    startDate: p.startDate,
    dueDate: p.dueDate,
    budget: p.budget === null ? null : Number(p.budget),
    contractValue: p.contractValue === null ? null : Number(p.contractValue),
    tags: p.tags,
    clientPortalVisible: p.clientPortalVisible,
  };
}

export interface ProjectFormProps {
  defaultValues: ProjectFormIn;
  project?: ProjectDetailDto;
  submitLabel: string;
  onSubmit: (values: ProjectFormOut) => Promise<unknown>;
  onCancel?: () => void;
  disabled?: boolean;
  /** Render the action buttons inside a dialog footer style. */
  footerClassName?: string;
}

export function ProjectForm({ defaultValues, project, submitLabel, onSubmit, onCancel, disabled, footerClassName }: ProjectFormProps) {
  const { session } = useAuth();
  const clients = useClientOptions();
  const members = useMemberOptions();
  const [tags, setTags] = useState((defaultValues.tags ?? []).join(', '));
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<ProjectFormIn, unknown, ProjectFormOut>({ resolver: zodResolver(createProjectSchema), defaultValues });

  const clientOpts = [...clients.options];
  if (project?.client && !clientOpts.some((c) => c.id === project.client!.id)) clientOpts.unshift(project.client);
  const managerOpts = withMembers(members.options, project?.manager);
  const currency = project?.currency ?? session?.tenant?.currency ?? 'INR';

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit({ ...values, tags: [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))] });
    } catch (e) {
      if (!applyApiErrors(e, setError)) throw e;
    }
  });

  return (
    <form onSubmit={(e) => void submit(e).catch(() => undefined)} noValidate>
      <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-6">
        <FormField label="Project name" required error={errors.name?.message} className="sm:col-span-4">
          <Input autoFocus={!project} placeholder="e.g. Website Revamp" {...register('name')} />
        </FormField>
        <FormField label="Code" error={errors.code?.message} className="sm:col-span-2" description={project ? 'Changing it renames all task keys.' : 'Leave empty to generate.'}>
          <Input placeholder="Auto" className="uppercase" maxLength={10} {...register('code')} />
        </FormField>
        <FormField
          label="Client"
          error={errors.clientId?.message}
          className="sm:col-span-3"
          description={clients.unavailable ? 'Client list unavailable for your role — leave as internal or ask an admin.' : undefined}
        >
          <Select {...register('clientId', { setValueAs: emptyToNull })} placeholder={clients.isLoading ? 'Loading…' : 'Internal project (no client)'} options={clientOpts.map((c) => ({ value: c.id, label: c.name }))} />
        </FormField>
        <FormField label="Project manager" error={errors.managerId?.message} className="sm:col-span-3" description={members.degraded ? 'Team directory unavailable — defaults to you.' : undefined}>
          <Select {...register('managerId', { setValueAs: emptyToNull })} placeholder="Me" options={managerOpts.map((m) => ({ value: m.membershipId, label: m.name }))} />
        </FormField>
        <FormField label="Status" error={errors.status?.message} className="sm:col-span-2">
          <Select {...register('status')} options={enumOptions(PROJECT_STATUSES, enumLabel)} />
        </FormField>
        <FormField label="Priority" error={errors.priority?.message} className="sm:col-span-2">
          <Select {...register('priority')} options={enumOptions(PRIORITIES, enumLabel)} />
        </FormField>
        <FormField label="Billing type" error={errors.billingType?.message} className="sm:col-span-2">
          <Select {...register('billingType')} options={enumOptions(BILLING_TYPES, enumLabel)} />
        </FormField>
        <FormField label="Start date" error={errors.startDate?.message} className="sm:col-span-3">
          <Input type="date" {...register('startDate')} />
        </FormField>
        <FormField label="Due date" error={errors.dueDate?.message} className="sm:col-span-3">
          <Input type="date" {...register('dueDate')} />
        </FormField>
        <FormField label={`Budget (${currency})`} error={errors.budget?.message} className="sm:col-span-3" description="Spend is tracked from approved expenses.">
          <Input type="number" min={0} step="0.01" inputMode="decimal" {...register('budget', { setValueAs: emptyToNull })} />
        </FormField>
        <FormField label={`Contract value (${currency})`} error={errors.contractValue?.message} className="sm:col-span-3">
          <Input type="number" min={0} step="0.01" inputMode="decimal" {...register('contractValue', { setValueAs: emptyToNull })} />
        </FormField>
        <FormField label="Category" error={errors.category?.message} className="sm:col-span-3">
          <Input placeholder="e.g. Web development" {...register('category')} />
        </FormField>
        <FormField label="Tags" className="sm:col-span-3" description="Comma separated">
          <Input value={tags} onChange={(e) => setTags(e.target.value)} />
        </FormField>
        <FormField label="Description" error={errors.description?.message} className="sm:col-span-6">
          <Textarea rows={3} {...register('description')} />
        </FormField>
        <div className="flex items-center justify-between gap-4 rounded-lg border p-3 sm:col-span-6">
          <div>
            <p className="text-sm font-medium">Visible in client portal</p>
            <p className="text-xs text-muted-foreground">Lets the client follow progress and milestones once the portal is enabled.</p>
          </div>
          <Controller control={control} name="clientPortalVisible" render={({ field }) => <Switch aria-label="Visible in client portal" checked={!!field.value} onCheckedChange={field.onChange} />} />
        </div>
      </fieldset>
      {!disabled && (
        <div className={footerClassName ?? 'mt-5 flex justify-end gap-2'}>
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" loading={isSubmitting} disabled={!!project && !isDirty && tags === (defaultValues.tags ?? []).join(', ')}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}
