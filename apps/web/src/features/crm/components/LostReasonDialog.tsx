import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';

const QUICK_REASONS = ['Budget too low', 'Chose a competitor', 'No response', 'Not a fit', 'Timeline mismatch'];

export function LostReasonDialog({
  open,
  onOpenChange,
  leadTitle,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadTitle?: string;
  onConfirm: (reason: string) => Promise<unknown> | void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (open) {
      setReason('');
      setError(undefined);
    }
  }, [open]);

  const submit = async () => {
    const r = reason.trim();
    if (!r) {
      setError('Please give a reason');
      return;
    }
    setBusy(true);
    try {
      await onConfirm(r);
      onOpenChange(false);
    } catch {
      // The caller reports the error; keep the dialog open so the user can retry.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Mark as lost</DialogTitle>
          <DialogDescription>{leadTitle ? `Why was “${leadTitle}” lost?` : 'Why was this lead lost?'} This helps improve your win rate.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {QUICK_REASONS.map((r) => (
              <Button key={r} type="button" size="sm" variant={reason === r ? 'secondary' : 'outline'} onClick={() => setReason(r)}>
                {r}
              </Button>
            ))}
          </div>
          <FormField label="Reason" required error={error}>
            <Textarea rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
          </FormField>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={submit} loading={busy}>
            Mark lost
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
