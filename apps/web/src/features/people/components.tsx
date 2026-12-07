import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** Read-only field with a copy-to-clipboard button. */
export function CopyField({ value, label = 'Invitation link' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success('Link copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy automatically — select the link and copy it manually");
    }
  };
  return (
    <div className="flex gap-2">
      <Input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
      <Button type="button" variant="outline" onClick={copy} aria-label="Copy link">
        {copied ? <Check className="text-success" /> : <Copy />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

/** Shown after creating or resending an invitation. */
export function InviteLinkResult({ email, inviteUrl, emailSent }: { email: string; inviteUrl: string; emailSent: boolean }) {
  return (
    <div className="space-y-3">
      {emailSent ? (
        <Alert variant="success" title={`Invitation emailed to ${email}`}>
          You can also share the link below directly. It works once and expires in 7 days.
        </Alert>
      ) : (
        <Alert variant="warning" title="Email delivery isn't configured — share this link directly">
          Send this link to <span className="font-medium text-foreground">{email}</span> over a channel you trust. It works once and expires in 7 days.
        </Alert>
      )}
      <CopyField value={inviteUrl} />
    </div>
  );
}

/** Thin horizontal bar used for utilization. */
export function UtilizationBar({ percent }: { percent: number | null }) {
  const value = percent ?? 0;
  const tone = value > 100 ? 'bg-destructive' : value > 80 ? 'bg-warning' : 'bg-primary';
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(value, 100)} aria-label="Utilization">
      <div className={`h-full rounded-full transition-[width] ${tone}`} style={{ width: `${Math.min(value, 100)}%` }} />
    </div>
  );
}
