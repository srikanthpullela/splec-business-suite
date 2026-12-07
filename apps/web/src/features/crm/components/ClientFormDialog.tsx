import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { CLIENT_STATUSES, CLIENT_TYPES, INDIAN_STATES, createClientSchema, enumLabel, type ClientDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useSession } from '@/lib/auth';
import { COUNTRY_OPTIONS, CURRENCY_OPTIONS } from '@/lib/constants';
import { useCreateClient, useMemberOptions, useUpdateClient } from '../api';
import { MemberSelect } from './shared';

type In = z.input<typeof createClientSchema>;
type Out = z.output<typeof createClientSchema>;

const STATE_OPTIONS = INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }));

function defaults(client: ClientDto | undefined, currency: string, membershipId?: string): In {
  return {
    name: client?.name ?? '',
    type: client?.type ?? 'COMPANY',
    status: client?.status ?? 'ACTIVE',
    email: client?.email ?? '',
    phone: client?.phone ?? '',
    website: client?.website ?? '',
    industry: client?.industry ?? '',
    gstin: client?.gstin ?? '',
    pan: client?.pan ?? '',
    addressLine1: client?.addressLine1 ?? '',
    addressLine2: client?.addressLine2 ?? '',
    city: client?.city ?? '',
    state: client?.state ?? '',
    stateCode: client?.stateCode ?? '',
    postalCode: client?.postalCode ?? '',
    country: client?.country ?? 'IN',
    currency: client?.currency ?? currency,
    paymentTermsDays: client?.paymentTermsDays ?? 15,
    notes: client?.notes ?? '',
    ownerId: client ? (client.owner?.membershipId ?? '') : (membershipId ?? ''),
  };
}

export function ClientFormDialog({
  open,
  onOpenChange,
  client,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  client?: ClientDto;
  onSaved?: (c: ClientDto) => void;
}) {
  const session = useSession();
  const members = useMemberOptions(open);
  const create = useCreateClient();
  const update = useUpdateClient(client?.id ?? '');
  const tenantCurrency = session.tenant?.currency ?? 'INR';
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(createClientSchema), defaultValues: defaults(client, tenantCurrency, session.membership?.id) });

  useEffect(() => {
    if (open) reset(defaults(client, tenantCurrency, session.membership?.id));
  }, [open, client, reset, tenantCurrency, session.membership?.id]);

  const country = watch('country');
  const gstin = watch('gstin');
  const stateCode = watch('stateCode');

  // Mirror the API: the first two GSTIN digits are the state code.
  useEffect(() => {
    const code = typeof gstin === 'string' ? gstin.trim().slice(0, 2) : '';
    if (/^\d{2}$/.test(code) && INDIAN_STATES.some((s) => s.code === code) && !stateCode) setValue('stateCode', code);
  }, [gstin, stateCode, setValue]);

  const onSubmit = handleSubmit(async (v) => {
    const indianState = INDIAN_STATES.find((s) => s.code === v.stateCode);
    const body = { ...v, state: v.country === 'IN' && indianState ? indianState.name : v.state };
    try {
      const saved = client ? await update.mutateAsync(body) : await create.mutateAsync(body);
      toast.success(client ? 'Client updated' : 'Client created', { description: saved.name });
      onOpenChange(false);
      onSaved?.(saved);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error(client ? "Couldn't update client" : "Couldn't create client", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{client ? 'Edit client' : 'New client'}</DialogTitle>
          <DialogDescription>Billing details are used on invoices. GSTIN and state determine CGST/SGST vs IGST.</DialogDescription>
        </DialogHeader>
        <form id="client-form" onSubmit={onSubmit} noValidate className="grid max-h-[65vh] grid-cols-1 gap-4 overflow-y-auto px-0.5 sm:grid-cols-2">
          <FormField label="Name" required error={errors.name?.message} className="sm:col-span-2">
            <Input autoFocus autoComplete="off" {...register('name')} />
          </FormField>
          <FormField label="Type" error={errors.type?.message}>
            <Select options={enumOptions(CLIENT_TYPES, enumLabel)} {...register('type')} />
          </FormField>
          <FormField label="Status" error={errors.status?.message}>
            <Select options={enumOptions(CLIENT_STATUSES, enumLabel)} {...register('status')} />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input type="email" autoComplete="off" {...register('email')} />
          </FormField>
          <FormField label="Phone" error={errors.phone?.message}>
            <Input type="tel" autoComplete="off" {...register('phone')} />
          </FormField>
          <FormField label="Website" error={errors.website?.message}>
            <Input placeholder="https://" {...register('website')} />
          </FormField>
          <FormField label="Industry" error={errors.industry?.message}>
            <Input {...register('industry')} />
          </FormField>
          <FormField label="GSTIN" description="15 characters, e.g. 36AABCS1429B1Z5" error={errors.gstin?.message}>
            <Input className="uppercase" maxLength={15} autoComplete="off" {...register('gstin')} />
          </FormField>
          <FormField label="PAN" error={errors.pan?.message}>
            <Input className="uppercase" maxLength={10} autoComplete="off" {...register('pan')} />
          </FormField>
          <FormField label="Address line 1" error={errors.addressLine1?.message} className="sm:col-span-2">
            <Input {...register('addressLine1')} />
          </FormField>
          <FormField label="Address line 2" error={errors.addressLine2?.message} className="sm:col-span-2">
            <Input {...register('addressLine2')} />
          </FormField>
          <FormField label="City" error={errors.city?.message}>
            <Input {...register('city')} />
          </FormField>
          <FormField label="Postal code" error={errors.postalCode?.message}>
            <Input {...register('postalCode')} />
          </FormField>
          <FormField label="Country" error={errors.country?.message}>
            <Select options={COUNTRY_OPTIONS} {...register('country')} />
          </FormField>
          {country === 'IN' ? (
            <FormField label="State (place of supply)" error={errors.stateCode?.message}>
              <Select placeholder="Select state" options={STATE_OPTIONS} {...register('stateCode')} />
            </FormField>
          ) : (
            <FormField label="State / region" error={errors.state?.message}>
              <Input {...register('state')} />
            </FormField>
          )}
          <FormField label="Currency" error={errors.currency?.message}>
            <Select options={CURRENCY_OPTIONS} {...register('currency')} />
          </FormField>
          <FormField label="Payment terms (days)" error={errors.paymentTermsDays?.message}>
            <Input type="number" min={0} max={365} {...register('paymentTermsDays')} />
          </FormField>
          <FormField label="Account owner" error={errors.ownerId?.message}>
            <MemberSelect members={members.data} emptyLabel="No owner" {...register('ownerId')} />
          </FormField>
          <div className="hidden sm:block" />
          <FormField label="Notes" error={errors.notes?.message} className="sm:col-span-2">
            <Textarea rows={3} {...register('notes')} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="client-form" loading={isSubmitting}>
            {client ? 'Save changes' : 'Create client'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
