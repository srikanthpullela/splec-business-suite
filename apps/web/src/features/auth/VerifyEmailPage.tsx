import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CircleCheck, MailX } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useVerifyEmail } from './api';
import { AuthHeading, AuthLayout } from './components/AuthLayout';

export default function VerifyEmailPage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const { status, refreshSession } = useAuth();
  const verify = useVerifyEmail();
  const started = useRef(false);
  const { mutate } = verify;

  useEffect(() => {
    if (started.current || token.length < 20) return;
    started.current = true;
    mutate({ token });
  }, [token, mutate]);

  useEffect(() => {
    if (verify.isSuccess && status === 'authenticated') void refreshSession();
  }, [verify.isSuccess, status, refreshSession]);

  const continueTo = status === 'authenticated' ? '/dashboard' : '/login';
  const continueLabel = status === 'authenticated' ? 'Continue to dashboard' : 'Sign in';

  let content;
  if (token.length < 20) {
    content = (
      <Result
        icon={<MailX className="size-5" />}
        tone="danger"
        title="Invalid verification link"
        description="This link is incomplete. Open the most recent verification email, or request a new one from the banner inside the app."
      />
    );
  } else if (verify.isPending || verify.isIdle) {
    content = (
      <div className="flex flex-col items-center gap-4 py-10 text-center" aria-live="polite">
        <Spinner className="size-6" label="Verifying your email" />
        <p className="text-sm text-muted-foreground">Verifying your email address…</p>
      </div>
    );
  } else if (verify.isSuccess) {
    content = (
      <Result
        icon={<CircleCheck className="size-5" />}
        tone="success"
        title="Email verified"
        description="Thanks! Your email address is confirmed."
      />
    );
  } else {
    content = (
      <Result
        icon={<MailX className="size-5" />}
        tone="danger"
        title="We couldn’t verify your email"
        description={`${apiErrorMessage(verify.error)} The link may have expired — sign in and use “Resend verification” to get a new one.`}
      />
    );
  }

  return (
    <AuthLayout>
      {content}
      {!(verify.isPending && token.length >= 20) && (
        <Button asChild size="lg" className="mt-6 w-full">
          <Link to={continueTo}>{continueLabel}</Link>
        </Button>
      )}
    </AuthLayout>
  );
}

function Result({
  icon,
  tone,
  title,
  description,
}: {
  icon: ReactNode;
  tone: 'success' | 'danger';
  title: string;
  description: string;
}) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'}>
      <div
        className={
          tone === 'success'
            ? 'mb-6 flex size-11 items-center justify-center rounded-xl bg-success/12 text-success'
            : 'mb-6 flex size-11 items-center justify-center rounded-xl bg-destructive/10 text-destructive'
        }
      >
        {icon}
      </div>
      <AuthHeading title={title} description={description} />
    </div>
  );
}
