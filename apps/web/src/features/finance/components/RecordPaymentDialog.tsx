import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { PAYMENT_METHODS, enumLabel, recordPaymentSchema, toScaledInt, type RecordPaymentForm, type RecordPaymentInput } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { useInvoices, useRecordPayment } from '../api';
import { todayLocal } from '../utils';

export interface PayableInvoice {
  id: string;
  number: string;
  clientName: string;
  balanceDue: string;
  currency: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-selected invoice; when omitted the user picks one with a balance due. */
  invoice?: PayableInvoice | null;
}

export function RecordPaymentDialog({ open, onOpenChange, invoice }: Props) {
  const record = useRecordPayment();
  const openInvoices = useInvoices({ status: 'ISSUED,PARTIALLY_PAID,OVERDUE', pageSize: 100, sort: 'dueDate' }, open && !invoice);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RecordPaymentForm, unknown, RecordPaymentInput>({
    resolver: zodResolver(recordPaymentSchema),
    defaultValues: { invoiceId: invoice?.id ?? '', amount: invoice?.balanceDue ?? '', method: 'BANK_TRANSFER', receivedAt: todayLocal(), reference: '', notes: '' },
  });

  const presetId = invoice?.id ?? '';
  const presetBalance = invoice?.balanceDue ?? '';
  useEffect(() => {
    if (open) reset({ invoiceId: presetId, amount: presetBalance, method: 'BANK_TRANSFER', receivedAt: todayLocal(), reference: '', notes: '' });
  }, [open, presetId, presetBalance, reset]);

  const invoiceId = watch('invoiceId');
  const amount = watch('amount');
  const options = openInvoices.data?.items ?? [];
  const selected: PayableInvoice | undefined = useMemo(() => invoice ?? options.find((i) => i.id === invoiceId), [invoice, options, invoiceId]);
  const exceeds = (() => {
    if (!selected || amount === '' || amount === undefined) return false;
    try {
      return toScaledInt(String(amount), 2) > toScaledInt(selected.balanceDue, 2);
    } catch {
      return false;
    }
  })();

  const onSubmit = handleSubmit((v) =>
    record
      .mutateAsync(v)
      .then((p) => {
        toast.success('Payment recorded', { description: `Receipt ${p.receiptNumber} · ${formatCurrency(p.amount, p.currency)}` });
        onOpenChange(false);
      })
      .catch((e) => {
        if (!applyApiErrors(e, setError)) toast.error("Couldn't record payment", { description: apiErrorMessage(e) });
      }),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>Record money received outside the app (bank transfer, UPI, cheque, cash…). A receipt number is generated automatically.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {invoice ? (
            <div className="rounded-lg border bg-subtle px-3 py-2 text-sm">
              <div className="font-medium">{invoice.number}</div>
              <div className="text-muted-foreground">
                {invoice.clientName} · Balance due {formatCurrency(invoice.balanceDue, invoice.currency)}
              </div>
            </div>
          ) : (
            <FormField label="Invoice" required error={errors.invoiceId?.message} description={openInvoices.isError ? apiErrorMessage(openInvoices.error) : undefined}>
              <Select
                {...register('invoiceId', {
                  onChange: (e) => {
                    const inv = options.find((i) => i.id === e.target.value);
                    if (inv) setValue('amount', inv.balanceDue);
                  },
                })}
                placeholder={openInvoices.isLoading ? 'Loading invoices…' : options.length ? 'Select an invoice with a balance due' : 'No unpaid invoices'}
                options={options.map((i) => ({ value: i.id, label: `${i.number} · ${i.clientName} · ${formatCurrency(i.balanceDue, i.currency)} due` }))}
              />
            </FormField>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Amount" required error={errors.amount?.message} description={selected ? `Max ${formatCurrency(selected.balanceDue, selected.currency)}` : undefined}>
              <Input type="number" inputMode="decimal" step="0.01" min="0" {...register('amount')} />
            </FormField>
            <FormField label="Received on" required error={errors.receivedAt?.message}>
              <Input type="date" max={todayLocal()} {...register('receivedAt')} />
            </FormField>
            <FormField label="Method" required error={errors.method?.message}>
              <Select {...register('method')} options={enumOptions(PAYMENT_METHODS, enumLabel)} />
            </FormField>
            <FormField label="Reference" error={errors.reference?.message} description="UTR, cheque no., transaction id">
              <Input {...register('reference')} />
            </FormField>
          </div>
          <FormField label="Notes" error={errors.notes?.message}>
            <Textarea rows={2} {...register('notes')} />
          </FormField>
          {exceeds && <Alert variant="warning">Amount is more than the balance due. Overpayments are not accepted.</Alert>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={exceeds}>
              Record payment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
