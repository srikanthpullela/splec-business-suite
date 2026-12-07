import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { QuotationDetailDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useMarkQuotation } from '../api';

/** Staff records a decision the client communicated offline (email, phone, signed copy). */
export function MarkDecisionDialog({
  quotation,
  decision,
  onOpenChange,
}: {
  quotation: QuotationDetailDto;
  decision: 'ACCEPTED' | 'REJECTED' | null;
  onOpenChange: (open: boolean) => void;
}) {
  const mark = useMarkQuotation();
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (decision) setReason('');
  }, [decision]);
  const accepted = decision === 'ACCEPTED';

  const submit = async () => {
    if (!decision) return;
    try {
      await mark.mutateAsync({ id: quotation.id, decision, reason: reason.trim() || null });
      toast.success(
        accepted ? `${quotation.number} marked as accepted` : `${quotation.number} marked as rejected`,
      );
      onOpenChange(false);
    } catch (e) {
      toast.error("Couldn't record the decision", { description: apiErrorMessage(e) });
    }
  };

  return (
    <Dialog open={!!decision} onOpenChange={(o) => !mark.isPending && onOpenChange(o)}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{accepted ? 'Mark as accepted?' : 'Mark as rejected?'}</DialogTitle>
          <DialogDescription>
            {accepted
              ? `Record that ${quotation.client.name} accepted this quotation outside the app (by email, phone or a signed copy). You can then convert it into an invoice or project.`
              : `Record that ${quotation.client.name} declined this quotation. You can still revise it later.`}
          </DialogDescription>
        </DialogHeader>
        <FormField label={accepted ? 'Note' : 'Reason'} description="Optional — kept in the audit log.">
          <Textarea
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={accepted ? 'e.g. Approved by email on 7 Dec' : 'e.g. Budget not approved'}
          />
        </FormField>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={mark.isPending}>
            Cancel
          </Button>
          <Button variant={accepted ? 'default' : 'destructive'} onClick={submit} loading={mark.isPending}>
            {accepted ? 'Mark accepted' : 'Mark rejected'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
