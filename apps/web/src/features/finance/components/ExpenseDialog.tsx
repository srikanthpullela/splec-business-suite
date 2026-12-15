import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { EXPENSE_CATEGORIES, PAYMENT_METHODS, createExpenseSchema, enumLabel, type AttachmentDto, type CreateExpenseForm, type CreateExpenseInput, type ExpenseDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { AttachmentsField } from '@/features/attachments/components/AttachmentsField';
import { apiErrorMessage } from '@/lib/api';
import { financeKeys, useProjectOptions, useSaveExpense } from '../api';
import { useCanAttachToExpense } from './ExpenseReceipts';
import { todayLocal } from '../utils';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense?: ExpenseDto | null;
}

const blank = (): CreateExpenseForm => ({
  category: 'SOFTWARE_SUBSCRIPTIONS',
  description: '',
  vendor: '',
  amount: '',
  taxAmount: '0',
  expenseDate: todayLocal(),
  projectId: '',
  paymentMethod: '',
  isRecurring: false,
  notes: '',
});

export function ExpenseDialog({ open, onOpenChange, expense }: Props) {
  const save = useSaveExpense();
  const projects = useProjectOptions(undefined, open);
  const qc = useQueryClient();
  const canAttach = useCanAttachToExpense()(expense);
  const [files, setFiles] = useState<AttachmentDto[]>([]);
  const [uploading, setUploading] = useState(false);
  /** On an existing expense files are saved straight away, so the list needs to show them. */
  const filesChanged = () => expense && void qc.invalidateQueries({ queryKey: financeKeys.expenses });
  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateExpenseForm, unknown, CreateExpenseInput>({ resolver: zodResolver(createExpenseSchema), defaultValues: blank() });

  useEffect(() => {
    if (!open) return;
    setFiles(expense?.attachments ?? []);
    reset(
      expense
        ? {
            category: expense.category,
            description: expense.description,
            vendor: expense.vendor ?? '',
            amount: expense.amount,
            taxAmount: expense.taxAmount,
            expenseDate: expense.expenseDate,
            projectId: expense.projectId ?? '',
            paymentMethod: expense.paymentMethod ?? '',
            isRecurring: expense.isRecurring,
            notes: expense.notes ?? '',
          }
        : blank(),
    );
  }, [open, expense, reset]);

  const onSubmit = handleSubmit((v) =>
    save
      .mutateAsync({
        id: expense?.id,
        body: { ...v, projectId: v.projectId || null, paymentMethod: v.paymentMethod || null, ...(!expense && { attachmentIds: files.map((f) => f.id) }) },
      })
      .then((saved) => {
        toast.success(expense ? 'Expense updated' : 'Expense submitted', {
          description: expense && expense.status !== saved.status ? 'Changes sent it back for approval.' : undefined,
        });
        onOpenChange(false);
      })
      .catch((e) => {
        if (!applyApiErrors(e, setError)) toast.error("Couldn't save expense", { description: apiErrorMessage(e) });
      }),
  );

  const recurring = watch('isRecurring');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{expense ? 'Edit expense' : 'Add expense'}</DialogTitle>
          <DialogDescription>Expenses are submitted for approval before they count towards spend and project costs.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {expense?.status === 'REJECTED' && expense.rejectionReason && <Alert variant="danger" title="Rejected">{expense.rejectionReason}</Alert>}
          {expense && expense.status !== 'SUBMITTED' && (
            <Alert variant="warning">Changing amount, category, date, project or currency sends this {expense.status.toLowerCase()} expense back for approval.</Alert>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Description" required error={errors.description?.message} className="sm:col-span-2">
              <Input {...register('description')} placeholder="e.g. AWS invoice — November" />
            </FormField>
            <FormField label="Category" required error={errors.category?.message}>
              <Select {...register('category')} options={enumOptions(EXPENSE_CATEGORIES, enumLabel)} />
            </FormField>
            <FormField label="Vendor" error={errors.vendor?.message}>
              <Input {...register('vendor')} />
            </FormField>
            <FormField label="Amount (incl. tax)" required error={errors.amount?.message}>
              <Input type="number" inputMode="decimal" step="0.01" min="0" {...register('amount')} />
            </FormField>
            <FormField label="Tax included (GST)" error={errors.taxAmount?.message} description="Input tax portion, for reference.">
              <Input type="number" inputMode="decimal" step="0.01" min="0" {...register('taxAmount')} />
            </FormField>
            <FormField label="Expense date" required error={errors.expenseDate?.message}>
              <Input type="date" {...register('expenseDate')} />
            </FormField>
            <FormField label="Paid via" error={errors.paymentMethod?.message}>
              <Select {...register('paymentMethod')} placeholder="Not specified" options={enumOptions(PAYMENT_METHODS, enumLabel)} />
            </FormField>
            <FormField
              label="Project"
              error={errors.projectId?.message}
              description={projects.isError ? 'Projects unavailable — leave blank for overheads.' : 'Direct project costs feed project profitability.'}
              className="sm:col-span-2"
            >
              <Select
                {...register('projectId')}
                disabled={projects.isError}
                placeholder={projects.isLoading ? 'Loading…' : 'No project (overhead)'}
                options={(projects.data?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
              />
            </FormField>
          </div>
          <div className="flex items-start gap-3 rounded-lg border p-3">
            <Controller name="isRecurring" control={control} render={({ field }) => <Switch id="exp-recurring" checked={!!field.value} onCheckedChange={field.onChange} />} />
            <label htmlFor="exp-recurring" className="text-sm">
              <span className="font-medium">Recurring expense</span>
              <span className="block text-muted-foreground">
                Flags this as a recurring cost for reporting. {recurring ? 'Automatic scheduling of future entries is coming soon — add each occurrence manually for now.' : ''}
              </span>
            </label>
          </div>
          <FormField label="Notes" error={errors.notes?.message}>
            <Textarea rows={2} {...register('notes')} />
          </FormField>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Receipts</p>
            <AttachmentsField
              attachments={files}
              target={expense ? { expenseId: expense.id } : undefined}
              canAdd={canAttach}
              onAdded={(a) => {
                setFiles((list) => [...list, a]);
                filesChanged();
              }}
              onRemoved={(id) => {
                setFiles((list) => list.filter((f) => f.id !== id));
                filesChanged();
              }}
              onUploadingChange={setUploading}
              emptyText="No receipts attached."
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={uploading}>
              {expense ? 'Save changes' : 'Submit expense'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
