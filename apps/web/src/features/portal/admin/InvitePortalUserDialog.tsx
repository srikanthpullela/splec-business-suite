import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Check, Copy, MailCheck, MailWarning, UserPlus } from 'lucide-react';
import { invitePortalUserSchema, type InvitePortalUserResponse } from '@splec/shared';
import { apiErrorMessage } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useClientPortalUsers, useInvitePortalUser } from '../api';

const formSchema = invitePortalUserSchema.extend({ clientId: z.uuid('Choose a client') });
type FormIn = z.input<typeof formSchema>;
type FormOut = z.output<typeof formSchema>;

/**
 * Invite someone from a client to the portal. With `clients`, the client can be picked; otherwise the
 * dialog is for `clientId`. The primary contact's email is suggested. On success the single-use link is
 * shown (with copy) together with whether the email went out.
 */
export function InvitePortalUserDialog({
  open,
  onOpenChange,
  clientId,
  clientName,
  clients,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientId?: string | null;
  clientName?: string;
  clients?: { id: string; name: string }[];
}) {
  const [result, setResult] = useState<{ response: InvitePortalUserResponse; clientName: string } | null>(null);
  useEffect(() => {
    if (open) setResult(null);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {result ? (
          <InviteLinkView response={result.response} clientName={result.clientName} onDone={() => onOpenChange(false)} onAnother={() => setResult(null)} />
        ) : (
          <InviteForm
            clientId={clientId ?? null}
            clientName={clientName}
            clients={clients}
            onCancel={() => onOpenChange(false)}
            onInvited={(response, name) => setResult({ response, clientName: name })}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function InviteForm({
  clientId,
  clientName,
  clients,
  onCancel,
  onInvited,
}: {
  clientId: string | null;
  clientName?: string;
  clients?: { id: string; name: string }[];
  onCancel: () => void;
  onInvited: (r: InvitePortalUserResponse, clientName: string) => void;
}) {
  const invite = useInvitePortalUser();
  const {
    register,
    handleSubmit,
    setValue,
    setError,
    watch,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(formSchema), defaultValues: { clientId: clientId ?? '', email: '', name: '' } });
  const selected = watch('clientId');
  const users = useClientPortalUsers(selected || null);
  const contacts = useMemo(() => (users.data?.contacts ?? []).filter((c) => !c.portalStatus), [users.data]);
  const name = clients?.find((c) => c.id === selected)?.name ?? users.data?.client.name ?? clientName ?? 'the client';

  // Suggest the primary contact when the email is still empty.
  useEffect(() => {
    const first = contacts[0];
    if (first && !getValues('email')) {
      setValue('email', first.email);
      setValue('name', first.name);
    }
  }, [contacts, getValues, setValue]);

  const onSubmit = handleSubmit(async (v) => {
    try {
      const res = await invite.mutateAsync({ clientId: v.clientId, email: v.email, name: v.name });
      onInvited(res, name);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error('Couldn’t send the invitation', { description: apiErrorMessage(e) });
    }
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Invite to the client portal</DialogTitle>
        <DialogDescription>
          They’ll get a secure, single-use link (valid 7 days) to create their account. Client users only see what you share with {name}.
        </DialogDescription>
      </DialogHeader>
      <form id="invite-portal-user" onSubmit={onSubmit} className="space-y-4" noValidate>
        {clients && (
          <FormField label="Client" required error={errors.clientId?.message}>
            <Select
              placeholder="Choose a client"
              options={clients.map((c) => ({ value: c.id, label: c.name }))}
              {...register('clientId', {
                onChange: () => {
                  setValue('email', '');
                  setValue('name', '');
                },
              })}
            />
          </FormField>
        )}
        {contacts.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Contacts</p>
            <div className="flex flex-wrap gap-2">
              {contacts.slice(0, 6).map((c) => {
                const active = watch('email') === c.email;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setValue('email', c.email, { shouldValidate: true });
                      setValue('name', c.name);
                    }}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active ? 'border-primary bg-primary-soft text-primary-soft-foreground' : 'hover:bg-accent',
                    )}
                  >
                    {c.name}
                    {c.isPrimary && <span className="text-muted-foreground"> · primary</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <FormField label="Email" required error={errors.email?.message}>
          <Input type="email" autoComplete="off" placeholder="name@client.com" {...register('email')} />
        </FormField>
        <FormField label="Name" error={errors.name?.message} description="Used to greet them in the invitation email.">
          <Input autoComplete="off" {...register('name')} />
        </FormField>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" form="invite-portal-user" loading={isSubmitting}>
          {!isSubmitting && <UserPlus />} Send invitation
        </Button>
      </DialogFooter>
    </>
  );
}

/** Invitation link with copy button and email delivery status (also used after "Resend"). */
export function InviteLinkView({
  response,
  clientName,
  onDone,
  onAnother,
}: {
  response: InvitePortalUserResponse;
  clientName: string;
  onDone: () => void;
  onAnother?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(response.inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Couldn’t copy — select the link and copy it manually');
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Invitation ready</DialogTitle>
        <DialogDescription>
          {response.invitation.email} can join {clientName}’s portal until {formatDate(response.invitation.expiresAt, 'd MMM yyyy, h:mm a')}.
        </DialogDescription>
      </DialogHeader>
      {response.emailSent ? (
        <Alert variant="success" title="Email sent">
          <span className="inline-flex items-center gap-1">
            <MailCheck className="size-3.5" /> We emailed the invitation to {response.invitation.email}.
          </span>
        </Alert>
      ) : (
        <Alert variant="warning" title="Email not sent">
          <span className="inline-flex items-center gap-1">
            <MailWarning className="size-3.5" /> Email isn’t configured for your workspace — share this link with them directly.
          </span>
        </Alert>
      )}
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium">Invitation link</p>
        <div className="flex gap-2">
          <Input readOnly value={response.inviteUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" className="font-mono text-xs" />
          <Button variant="outline" onClick={copy} aria-label="Copy invitation link">
            {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">The link works once. Anyone with it can create the account, so share it only with this person.</p>
      </div>
      <DialogFooter>
        {onAnother && (
          <Button variant="outline" onClick={onAnother}>
            Invite another
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}
