import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AttachmentDto, ExpenseDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AttachmentsField } from '@/features/attachments/components/AttachmentsField';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatDate } from '@/lib/utils';
import { financeKeys } from '../api';

/** Who may add receipts: anyone who can edit expenses, or the submitter while their expense awaits a decision. */
export function useCanAttachToExpense() {
  const { can, session } = useAuth();
  return (expense: ExpenseDto | null | undefined) => {
    if (!expense) return true;
    if (can('expenses.update')) return true;
    const locked = expense.status === 'APPROVED' || expense.status === 'PAID';
    return !locked && can('expenses.create') && !!session?.membership && expense.createdBy?.membershipId === session.membership.id;
  };
}

/** The receipts of one expense: view them, and add or remove them where allowed. */
export function ExpenseReceiptsDialog({ expense, onOpenChange }: { expense: ExpenseDto | null; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const canAttach = useCanAttachToExpense();
  const [files, setFiles] = useState<AttachmentDto[]>([]);
  useEffect(() => setFiles(expense?.attachments ?? []), [expense]);
  const changed = () => void qc.invalidateQueries({ queryKey: financeKeys.expenses });

  return (
    <Dialog open={!!expense} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Receipts</DialogTitle>
          <DialogDescription>
            {expense && `${expense.description} · ${formatCurrency(expense.amount, expense.currency)} · ${formatDate(expense.expenseDate)}`}
          </DialogDescription>
        </DialogHeader>
        {expense && (
          <AttachmentsField
            attachments={files}
            target={{ expenseId: expense.id }}
            canAdd={canAttach(expense)}
            onAdded={(a) => {
              setFiles((list) => [...list, a]);
              changed();
            }}
            onRemoved={(id) => {
              setFiles((list) => list.filter((f) => f.id !== id));
              changed();
            }}
            emptyText="No receipts attached."
          />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
