import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { rejectTimesheetSchema, type RejectTimesheetInput } from '@splec/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useTimesheetDecision } from '../api';

/** Reject a submitted timesheet with a reason the person will see. */
export function RejectTimesheetDialog({
  timesheetId,
  who,
  onOpenChange,
}: {
  timesheetId: string | null;
  who: string;
  onOpenChange: (open: boolean) => void;
}) {
  const decide = useTimesheetDecision();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RejectTimesheetInput>({
    resolver: zodResolver(rejectTimesheetSchema),
    defaultValues: { reason: '' },
  });
  useEffect(() => {
    if (timesheetId) reset({ reason: '' });
  }, [timesheetId, reset]);

  const onSubmit = handleSubmit((body) =>
    decide
      .mutateAsync({ id: timesheetId!, action: 'reject', body })
      .then(() => {
        toast.success('Timesheet sent back for changes');
        onOpenChange(false);
      })
      .catch((e) => {
        if (!applyApiErrors(e, setError))
          toast.error("Couldn't reject the timesheet", { description: apiErrorMessage(e) });
      }),
  );

  return (
    <Dialog open={!!timesheetId} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Request changes</DialogTitle>
          <DialogDescription>
            {who} will be notified with your reason and can edit and resubmit the week.
          </DialogDescription>
        </DialogHeader>
        <form id="reject-timesheet" onSubmit={onSubmit} noValidate>
          <FormField label="Reason" required error={errors.reason?.message}>
            <Textarea
              rows={3}
              placeholder="e.g. Please split the 6h on Tuesday across the tasks you worked on"
              autoFocus
              {...register('reason')}
            />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="reject-timesheet" variant="destructive" loading={isSubmitting}>
            Reject timesheet
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
