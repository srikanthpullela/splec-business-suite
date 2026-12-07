import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Building2, Link2, UserPlus } from 'lucide-react';
import { enumLabel, type LeadDetailDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { useConvertLead, useLeadDuplicates } from '../api';

const NEW = '__new__';

export function ConvertLeadDialog({ open, onOpenChange, lead }: { open: boolean; onOpenChange: (o: boolean) => void; lead: LeadDetailDto }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canCreate = can('clients.create');
  const dups = useLeadDuplicates(lead.id, open);
  const convert = useConvertLead(lead.id);
  const [choice, setChoice] = useState<string>(NEW);

  useEffect(() => {
    if (open && dups.data) setChoice(dups.data[0]?.id ?? NEW);
  }, [open, dups.data]);

  const submit = async () => {
    try {
      const res = await convert.mutateAsync(choice === NEW ? { createNew: true } : { existingClientId: choice });
      toast.success(res.linkedExisting ? 'Lead linked to client' : 'Client created', { description: res.client.name });
      onOpenChange(false);
      navigate(`/crm/clients/${res.client.id}`);
    } catch (e) {
      toast.error("Couldn't convert lead", { description: apiErrorMessage(e) });
    }
  };

  const newName = lead.companyName || lead.contactName;
  const options = dups.data ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Convert to client</DialogTitle>
          <DialogDescription>The lead will be marked as won and linked to a client record.</DialogDescription>
        </DialogHeader>
        {dups.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : dups.error ? (
          <ErrorState error={dups.error} onRetry={() => dups.refetch()} compact />
        ) : (
          <div className="space-y-3" role="radiogroup" aria-label="Client to use">
            {options.length > 0 && (
              <Alert variant="warning" title="Possible existing client">
                We found {options.length === 1 ? 'a client' : `${options.length} clients`} matching this lead. Link to it to avoid duplicating customer records.
              </Alert>
            )}
            {options.map((c) => (
              <ChoiceRow key={c.id} selected={choice === c.id} onSelect={() => setChoice(c.id)} icon={Link2}>
                <div className="min-w-0">
                  <p className="truncate font-medium">Link to {c.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{[enumLabel(c.type), c.email, c.phone].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  {c.matchedOn.map((m) => (
                    <Badge key={m} variant="warning">
                      Same {m}
                    </Badge>
                  ))}
                </div>
              </ChoiceRow>
            ))}
            {canCreate ? (
              <ChoiceRow selected={choice === NEW} onSelect={() => setChoice(NEW)} icon={lead.companyName ? Building2 : UserPlus}>
                <div className="min-w-0">
                  <p className="truncate font-medium">Create new client “{newName}”</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {lead.companyName ? 'Company' : 'Individual'} · {lead.contactName} becomes the primary contact
                  </p>
                </div>
              </ChoiceRow>
            ) : (
              options.length === 0 && (
                <Alert variant="info" title="No matching clients">
                  You don’t have permission to create clients. Ask an admin to convert this lead.
                </Alert>
              )
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} loading={convert.isPending} disabled={dups.isLoading || (choice === NEW && !canCreate)}>
            {choice === NEW ? 'Create client' : 'Link client'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChoiceRow({
  selected,
  onSelect,
  icon: Icon,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: typeof Link2;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-3 rounded-lg border p-3 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'border-primary bg-primary-soft/40' : 'hover:bg-muted/50',
      )}
    >
      <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', selected ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
        <Icon className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2">{children}</div>
    </button>
  );
}
