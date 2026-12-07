import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { clientContactSchema, type ClientContactDto, type ClientContactFormValues, type ClientContactInput } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiErrorMessage } from '@/lib/api';
import { useSaveContact } from '../api';

function defaults(c?: ClientContactDto | null): ClientContactFormValues {
  return { name: c?.name ?? '', email: c?.email ?? '', phone: c?.phone ?? '', designation: c?.designation ?? '', isPrimary: c?.isPrimary ?? false };
}

export function ContactDialog({
  clientId,
  open,
  onOpenChange,
  contact,
}: {
  clientId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  contact?: ClientContactDto | null;
}) {
  const save = useSaveContact(clientId);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ClientContactFormValues, unknown, ClientContactInput>({ resolver: zodResolver(clientContactSchema), defaultValues: defaults(contact) });

  useEffect(() => {
    if (open) reset(defaults(contact));
  }, [open, contact, reset]);

  const onSubmit = handleSubmit(async (v) => {
    try {
      await save.mutateAsync({ ...v, contactId: contact?.id });
      toast.success(contact ? 'Contact updated' : 'Contact added');
      onOpenChange(false);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error("Couldn't save contact", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{contact ? 'Edit contact' : 'Add contact'}</DialogTitle>
          <DialogDescription>People you work with at this client.</DialogDescription>
        </DialogHeader>
        <form id="contact-form" onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
          <FormField label="Name" required error={errors.name?.message}>
            <Input autoFocus {...register('name')} />
          </FormField>
          <FormField label="Designation" error={errors.designation?.message}>
            <Input {...register('designation')} />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input type="email" {...register('email')} />
          </FormField>
          <FormField label="Phone" error={errors.phone?.message}>
            <Input type="tel" {...register('phone')} />
          </FormField>
          <Controller
            control={control}
            name="isPrimary"
            render={({ field }) => (
              <div className="flex items-center gap-2 sm:col-span-2">
                <Checkbox id="contact-primary" checked={!!field.value} onCheckedChange={(c) => field.onChange(c === true)} />
                <Label htmlFor="contact-primary" className="font-normal">
                  Primary contact (used on invoices and communication)
                </Label>
              </div>
            )}
          />
        </form>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="contact-form" loading={isSubmitting}>
            {contact ? 'Save' : 'Add contact'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
