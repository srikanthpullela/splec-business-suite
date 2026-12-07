import { useState } from 'react';
import { MailCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { useResendVerification } from '@/features/auth/api';

export function EmailVerificationBanner() {
  const { session } = useAuth();
  const [dismissed, setDismissed] = useState(false);
  const resend = useResendVerification();
  if (!session || session.user.emailVerified || dismissed) return null;

  const onResend = () =>
    resend.mutate(undefined, {
      onSuccess: () => toast.success('Verification email sent', { description: `Check ${session.user.email} for the link.` }),
      onError: (err) => toast.error("Couldn't send verification email", { description: apiErrorMessage(err) }),
    });

  return (
    <div role="status" className="flex items-center gap-3 border-b border-warning/25 bg-warning/10 px-4 py-2 text-sm lg:px-6">
      <MailCheck aria-hidden className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1">
        <span className="font-medium">Verify your email address.</span>{' '}
        <span className="text-muted-foreground">
          We sent a link to <span className="font-medium text-foreground">{session.user.email}</span>.
        </span>
      </p>
      <Button variant="outline" size="sm" className="h-7 bg-background" onClick={onResend} loading={resend.isPending} disabled={resend.isSuccess}>
        {resend.isSuccess ? 'Sent' : 'Resend verification'}
      </Button>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Dismiss"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
