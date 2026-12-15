import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ASSET_MANUAL_STATUSES, type AssetDetailDto, type AssetManualStatus } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useMemberOptions } from '@/features/projects/api';
import { todayLocal } from '@/features/finance/utils';
import { useAssignAsset, useReturnAsset } from '../api';
import { RETURN_STATUS_LABELS } from '../meta';

interface Props {
  asset: AssetDetailDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Gives the asset to someone; when someone already has it, this is a handover from them. */
export function AssignAssetDialog({ asset, open, onOpenChange }: Props) {
  const assign = useAssignAsset(asset.id);
  const members = useMemberOptions();
  const [membershipId, setMembershipId] = useState('');
  const [on, setOn] = useState(todayLocal());
  const [note, setNote] = useState('');
  const holder = asset.assignedTo;
  useEffect(() => {
    if (!open) return;
    setMembershipId('');
    setOn(todayLocal());
    setNote('');
  }, [open]);

  const submit = async () => {
    if (!membershipId) return toast.error('Choose who gets it');
    try {
      const saved = await assign.mutateAsync({ membershipId, assignedOn: on, note: note.trim() || null });
      toast.success(`${saved.tag} is now with ${saved.assignedTo?.name ?? 'them'}`);
      onOpenChange(false);
    } catch (e) {
      toast.error("Couldn't hand it over", { description: apiErrorMessage(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{holder ? `Hand ${asset.tag} to someone else` : `Give ${asset.tag} to someone`}</DialogTitle>
          <DialogDescription>{holder ? `${asset.name} is with ${holder.name} now. Their part of the history ends on the handover date.` : asset.name}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <FormField label="Give it to" required>
            <Select
              value={membershipId}
              onChange={(e) => setMembershipId(e.target.value)}
              placeholder={members.isLoading ? 'Loading…' : 'Choose a team member'}
              options={members.options.filter((m) => m.membershipId !== holder?.membershipId).map((m) => ({ value: m.membershipId, label: m.name }))}
            />
          </FormField>
          <FormField label="Handover date" required>
            <Input type="date" value={on} min={asset.assignedOn ?? undefined} onChange={(e) => setOn(e.target.value)} />
          </FormField>
          <FormField label="Note" description="Optional, e.g. “With charger and bag”.">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={assign.isPending} disabled={!membershipId || !on}>
              {holder ? 'Hand over' : 'Give it'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Records that the holder gave the asset back, and where it goes now. */
export function ReturnAssetDialog({ asset, open, onOpenChange }: Props) {
  const giveBack = useReturnAsset(asset.id);
  const [status, setStatus] = useState<AssetManualStatus>('IN_STOCK');
  const [on, setOn] = useState(todayLocal());
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!open) return;
    setStatus('IN_STOCK');
    setOn(todayLocal());
    setNote('');
  }, [open]);

  const submit = async () => {
    try {
      const saved = await giveBack.mutateAsync({ status, returnedOn: on, note: note.trim() || null });
      toast.success(`${saved.tag} returned`, { description: asset.assignedTo ? `From ${asset.assignedTo.name}` : undefined });
      onOpenChange(false);
    } catch (e) {
      toast.error("Couldn't record the return", { description: apiErrorMessage(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Take back {asset.tag}</DialogTitle>
          <DialogDescription>
            {asset.name}
            {asset.assignedTo ? ` from ${asset.assignedTo.name}` : ''}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <FormField label="Where does it go now?" required>
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value as AssetManualStatus)}
              options={ASSET_MANUAL_STATUSES.map((s) => ({ value: s, label: RETURN_STATUS_LABELS[s] }))}
            />
          </FormField>
          <FormField label="Return date" required>
            <Input type="date" value={on} min={asset.assignedOn ?? undefined} onChange={(e) => setOn(e.target.value)} />
          </FormField>
          <FormField label="Note" description="Optional, e.g. “Screen scratched”.">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={giveBack.isPending} disabled={!on}>
              Record return
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
