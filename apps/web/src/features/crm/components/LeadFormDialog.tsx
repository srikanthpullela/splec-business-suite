import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { LEAD_SOURCES, createLeadSchema, enumLabel, type LeadDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useSession } from '@/lib/auth';
import { CURRENCY_OPTIONS } from '@/lib/constants';
import { useCreateLead, useMemberOptions, usePipelineStages, useUpdateLead } from '../api';
import { ListInput, MemberSelect, fromLocalInput, toLocalInput } from './shared';

type In = z.input<typeof createLeadSchema>;
type Out = z.output<typeof createLeadSchema>;

export interface LeadFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When given, the dialog edits this lead. */
  lead?: LeadDto;
  /** Pre-selected stage for new leads (e.g. "+" on a board column). */
  defaultStageId?: string;
  onSaved?: (lead: LeadDto) => void;
}

function defaults(lead: LeadDto | undefined, currency: string, membershipId: string | undefined, stageId?: string): In {
  if (lead) {
    return {
      title: lead.title,
      contactName: lead.contactName,
      companyName: lead.companyName ?? '',
      email: lead.email ?? '',
      phone: lead.phone ?? '',
      source: lead.source,
      interestedServices: lead.interestedServices,
      budget: lead.budget ?? '',
      currency: lead.currency,
      expectedTimeline: lead.expectedTimeline ?? '',
      requirements: lead.requirements ?? '',
      assignedToId: lead.assignedTo?.membershipId ?? '',
      followUpAt: lead.followUpAt ?? '',
      tags: lead.tags,
    };
  }
  return {
    title: '',
    contactName: '',
    companyName: '',
    email: '',
    phone: '',
    source: 'MANUAL',
    interestedServices: [],
    budget: '',
    currency,
    expectedTimeline: '',
    requirements: '',
    assignedToId: membershipId ?? '',
    followUpAt: '',
    tags: [],
    stageId: stageId || undefined,
  };
}

export function LeadFormDialog({ open, onOpenChange, lead, defaultStageId, onSaved }: LeadFormDialogProps) {
  const session = useSession();
  const editing = Boolean(lead);
  const members = useMemberOptions(open);
  const stages = usePipelineStages();
  const create = useCreateLead();
  const update = useUpdateLead(lead?.id ?? '');
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({
    resolver: zodResolver(createLeadSchema),
    defaultValues: defaults(lead, session.tenant?.currency ?? 'INR', session.membership?.id, defaultStageId),
  });

  useEffect(() => {
    if (open) reset(defaults(lead, session.tenant?.currency ?? 'INR', session.membership?.id, defaultStageId));
  }, [open, lead, defaultStageId, reset, session.tenant?.currency, session.membership?.id]);

  const onSubmit = handleSubmit(async (v) => {
    try {
      let saved: LeadDto;
      if (lead) {
        const { stageId: _stage, title, ...rest } = v;
        saved = await update.mutateAsync({ ...rest, ...(title ? { title } : {}) });
        toast.success('Lead updated');
      } else {
        saved = await create.mutateAsync(v);
        toast.success('Lead created', { description: saved.title });
      }
      onOpenChange(false);
      onSaved?.(saved);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error(editing ? "Couldn't update lead" : "Couldn't create lead", { description: apiErrorMessage(e) });
    }
  });

  const openStages = (stages.data ?? []).filter((s) => s.type === 'OPEN');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit lead' : 'New lead'}</DialogTitle>
          <DialogDescription>
            {editing ? 'Update the prospect’s details.' : 'Capture a new prospect. It starts in the first stage of your pipeline unless you pick another.'}
          </DialogDescription>
        </DialogHeader>
        <form id="lead-form" onSubmit={onSubmit} className="grid max-h-[65vh] grid-cols-1 gap-4 overflow-y-auto px-0.5 sm:grid-cols-2" noValidate>
          <FormField label="Contact name" required error={errors.contactName?.message}>
            <Input autoFocus autoComplete="off" {...register('contactName')} />
          </FormField>
          <FormField label="Company" error={errors.companyName?.message}>
            <Input autoComplete="off" {...register('companyName')} />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input type="email" autoComplete="off" {...register('email')} />
          </FormField>
          <FormField label="Phone" error={errors.phone?.message}>
            <Input type="tel" autoComplete="off" {...register('phone')} />
          </FormField>
          <FormField label="Deal title" description="Defaults to the company and first service." error={errors.title?.message} className="sm:col-span-2">
            <Input autoComplete="off" placeholder="e.g. Acme — Mobile app" {...register('title')} />
          </FormField>
          <FormField label="Source" error={errors.source?.message}>
            <Select options={enumOptions(LEAD_SOURCES, enumLabel)} {...register('source')} />
          </FormField>
          {!editing ? (
            <FormField label="Stage" error={errors.stageId?.message}>
              <Select placeholder="First open stage" options={openStages.map((s) => ({ value: s.id, label: s.name }))} {...register('stageId', { setValueAs: (v) => v || undefined })} />
            </FormField>
          ) : (
            <div className="hidden sm:block" />
          )}
          <FormField label="Interested services" description="Separate with commas." error={errors.interestedServices?.message} className="sm:col-span-2">
            <Controller
              control={control}
              name="interestedServices"
              render={({ field }) => <ListInput key={String(open)} value={field.value} onChange={field.onChange} placeholder="Web app, Mobile app, UI/UX" />}
            />
          </FormField>
          <FormField label="Budget" error={errors.budget?.message}>
            <Input type="number" inputMode="decimal" min={0} step="0.01" {...register('budget')} />
          </FormField>
          <FormField label="Currency" error={errors.currency?.message}>
            <Select options={CURRENCY_OPTIONS} {...register('currency')} />
          </FormField>
          <FormField label="Expected timeline" error={errors.expectedTimeline?.message}>
            <Input placeholder="e.g. 3 months, Q2 launch" {...register('expectedTimeline')} />
          </FormField>
          <FormField label="Assigned to" error={errors.assignedToId?.message}>
            <MemberSelect members={members.data} {...register('assignedToId')} />
          </FormField>
          <FormField label="Follow-up" error={errors.followUpAt?.message}>
            <Controller
              control={control}
              name="followUpAt"
              render={({ field }) => (
                <Input type="datetime-local" value={toLocalInput(field.value)} onChange={(e) => field.onChange(fromLocalInput(e.target.value) ?? '')} />
              )}
            />
          </FormField>
          <FormField label="Tags" description="Separate with commas." error={errors.tags?.message}>
            <Controller
              control={control}
              name="tags"
              render={({ field }) => <ListInput key={String(open)} value={field.value} onChange={field.onChange} placeholder="hot, enterprise" />}
            />
          </FormField>
          <FormField label="Requirements" error={errors.requirements?.message} className="sm:col-span-2">
            <Textarea rows={4} placeholder="What does the prospect need?" {...register('requirements')} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="lead-form" loading={isSubmitting}>
            {editing ? 'Save changes' : 'Create lead'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
