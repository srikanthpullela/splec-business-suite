import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, Copy, KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import { DOMAIN_EVENTS, createWebhookSchema, enumLabel, type WebhookEndpointDto, type WebhookEndpointWithSecretDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCreateWebhook, useUpdateWebhook } from './api';

type In = z.input<typeof createWebhookSchema>;
type Out = z.output<typeof createWebhookSchema>;

const DOMAIN_LABELS: Record<string, string> = {
  tenant: 'Company',
  member: 'Team',
  lead: 'Leads',
  client: 'Clients',
  project: 'Projects',
  milestone: 'Milestones',
  task: 'Tasks',
  invoice: 'Invoices',
  payment: 'Payments',
  expense: 'Expenses',
  integration: 'Integrations',
};

export const EVENT_GROUPS: { domain: string; label: string; events: string[] }[] = Object.entries(
  DOMAIN_EVENTS.reduce<Record<string, string[]>>((acc, e) => {
    const d = e.split('.')[0];
    (acc[d] ??= []).push(e);
    return acc;
  }, {}),
).map(([domain, events]) => ({ domain, label: DOMAIN_LABELS[domain] ?? enumLabel(domain), events }));

export function eventLabel(e: string) {
  return enumLabel(e.split('.')[1] ?? e);
}

function EventPicker({ value, onChange, invalid }: { value: string[]; onChange: (v: string[]) => void; invalid?: boolean }) {
  const all = value.includes('*');
  const set = new Set(value);
  const toggle = (events: string[], on: boolean) => {
    const next = new Set(all ? [] : value);
    events.forEach((e) => (on ? next.add(e) : next.delete(e)));
    onChange([...next]);
  };
  return (
    <div className={cn('space-y-3 rounded-lg border border-border p-3', invalid && 'border-destructive')}>
      <label className="flex items-center gap-2 text-sm font-medium">
        <Checkbox checked={all} onCheckedChange={(c) => onChange(c === true ? ['*'] : [])} />
        All events <span className="font-normal text-muted-foreground">(including events added in future)</span>
      </label>
      <div className={cn('grid gap-3 sm:grid-cols-2', all && 'pointer-events-none opacity-50')} aria-disabled={all}>
        {EVENT_GROUPS.map((g) => {
          const selected = g.events.filter((e) => set.has(e)).length;
          const state = selected === 0 ? false : selected === g.events.length ? true : 'indeterminate';
          return (
            <fieldset key={g.domain} className="space-y-1.5">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={all || state} onCheckedChange={(c) => toggle(g.events, c === true)} disabled={all} />
                {g.label}
              </label>
              <div className="space-y-1 pl-6">
                {g.events.map((e) => (
                  <label key={e} className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Checkbox checked={all || set.has(e)} onCheckedChange={(c) => toggle([e], c === true)} disabled={all} />
                    <span>
                      {eventLabel(e)} <code className="text-[11px] opacity-70">{e}</code>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}

export function WebhookFormDialog({
  open,
  onOpenChange,
  endpoint,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  endpoint: WebhookEndpointDto | null;
  onCreated: (e: WebhookEndpointWithSecretDto) => void;
}) {
  const create = useCreateWebhook();
  const update = useUpdateWebhook();
  const defaults = useMemo<In>(
    () => ({ url: endpoint?.url ?? '', description: endpoint?.description ?? '', events: endpoint?.events ?? [] }),
    [endpoint],
  );
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(createWebhookSchema), defaultValues: defaults });

  useEffect(() => {
    if (open) reset(defaults);
  }, [open, defaults, reset]);

  const onSubmit = handleSubmit(async (v) => {
    try {
      if (endpoint) {
        await update.mutateAsync({ id: endpoint.id, ...v });
        toast.success('Webhook updated');
      } else {
        const created = await create.mutateAsync(v);
        onCreated(created);
      }
      onOpenChange(false);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error(endpoint ? "Couldn't update webhook" : "Couldn't add webhook", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <form onSubmit={onSubmit} noValidate className="contents">
          <DialogHeader>
            <DialogTitle>{endpoint ? 'Edit webhook endpoint' : 'Add webhook endpoint'}</DialogTitle>
            <DialogDescription>Elqyra sends a signed JSON POST to this URL whenever a selected event happens.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
            <FormField label="Endpoint URL" required error={errors.url?.message} description="HTTPS is required in production. Private and internal addresses are blocked.">
              <Input {...register('url')} placeholder="https://example.com/webhooks/elqyra" autoComplete="off" inputMode="url" />
            </FormField>
            <FormField label="Description" error={errors.description?.message}>
              <Textarea {...register('description')} rows={2} placeholder="e.g. Sync invoices to our ERP" />
            </FormField>
            <FormField label="Events" required error={errors.events?.message ?? errors.events?.root?.message}>
              <Controller control={control} name="events" render={({ field }) => <EventPicker value={field.value ?? []} onChange={field.onChange} invalid={!!errors.events} />} />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {endpoint ? 'Save changes' : 'Add endpoint'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function verificationSnippet() {
  return `// Express example — verify X-Elqyra-Signature before trusting the payload
const crypto = require('node:crypto');
const SECRET = process.env.ELQYRA_WEBHOOK_SECRET; // whsec_…

app.post('/webhooks/elqyra', express.raw({ type: 'application/json' }), (req, res) => {
  const header = req.get('X-Elqyra-Signature') || '';
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const expected = crypto.createHmac('sha256', SECRET).update(\`\${t}.\${req.body}\`).digest('hex');
  const valid = v1 && v1.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
  if (!valid || Math.abs(Date.now() / 1000 - Number(t)) > 300) return res.sendStatus(400);

  const event = JSON.parse(req.body); // { id, type, tenantId, occurredAt, data }
  // X-Elqyra-Delivery = event.id — use it to ignore duplicates.
  res.sendStatus(200);
});`;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() =>
        navigator.clipboard
          .writeText(value)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => toast.error("Couldn't copy — select and copy it manually"))
      }
    >
      {copied ? <Check /> : <Copy />} {copied ? 'Copied' : label}
    </Button>
  );
}

export function SecretRevealDialog({ endpoint, onClose }: { endpoint: WebhookEndpointWithSecretDto | null; onClose: () => void }) {
  return (
    <Dialog open={!!endpoint} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5" /> Signing secret
          </DialogTitle>
          <DialogDescription>
            For <span className="font-medium text-foreground">{endpoint?.url}</span>
          </DialogDescription>
        </DialogHeader>
        {endpoint && (
          <div className="space-y-4">
            <Alert variant="warning" title="Copy it now — it won't be shown again">
              Store it in your server's secret manager. If you lose it, rotate the secret to get a new one.
            </Alert>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded-lg border border-border bg-subtle px-3 py-2 font-mono text-sm select-all">{endpoint.secret}</code>
              <CopyButton value={endpoint.secret} label="Copy" />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Verify signatures (Node.js)</h3>
                <CopyButton value={verificationSnippet()} label="Copy code" />
              </div>
              <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-subtle p-3 text-xs leading-relaxed">
                <code>{verificationSnippet()}</code>
              </pre>
              <p className="text-xs text-muted-foreground">
                Header format: <code>X-Elqyra-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex HMAC-SHA256(secret, t + "." + raw body)&gt;</code>
              </p>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose}>I've saved the secret</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
