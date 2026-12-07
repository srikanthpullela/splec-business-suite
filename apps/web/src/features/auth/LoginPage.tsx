import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Mail, ShieldCheck, Sparkles } from 'lucide-react';
import { loginSchema, mfaCodeSchema } from '@splec/shared';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage, ApiError } from '@/lib/api';
import { safeRedirect } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { useAuthConfig, useDemoLogin } from './api';
import { AuthHeading, AuthLayout } from './components/AuthLayout';
import { PasswordInput } from './components/PasswordInput';

type LoginValues = z.input<typeof loginSchema>;
type MfaValues = z.input<typeof mfaCodeSchema>;

export default function LoginPage() {
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const next = safeRedirect(sp.get('next'));
  const [mfaToken, setMfaToken] = useState<string | null>(null);

  const { config } = useAuthConfig();
  const onSignedIn = () => navigate(next, { replace: true });

  return (
    <AuthLayout
      aside={
        config.registrationEnabled ? (
          <>
            New to Splec?{' '}
            <Link to="/register" className="font-medium text-primary hover:underline">
              Create an account
            </Link>
          </>
        ) : undefined
      }
    >
      {mfaToken ? (
        <MfaStep mfaToken={mfaToken} onBack={() => setMfaToken(null)} onDone={onSignedIn} />
      ) : (
        <CredentialsStep onMfa={setMfaToken} onDone={onSignedIn} demoEnabled={config.demoLoginEnabled} />
      )}
    </AuthLayout>
  );
}

function CredentialsStep({
  onMfa,
  onDone,
  demoEnabled,
}: {
  onMfa: (token: string) => void;
  onDone: () => void;
  demoEnabled: boolean;
}) {
  const { login, signInWithToken } = useAuth();
  const navigate = useNavigate();
  const demo = useDemoLogin();
  const [demoError, setDemoError] = useState<string | null>(null);

  const onDemo = async () => {
    setDemoError(null);
    try {
      const token = await demo.mutateAsync();
      await signInWithToken(token);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setDemoError(apiErrorMessage(err, 'The demo company is unavailable right now.'));
    }
  };
  const [sp] = useSearchParams();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues, unknown, z.output<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: sp.get('email') ?? '', password: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await login(values.email, values.password);
      if (res.mfaRequired) onMfa(res.mfaToken);
      else onDone();
    } catch (err) {
      if (applyApiErrors(err, setError)) return;
      setFormError(
        err instanceof ApiError && err.status === 401 ? 'Incorrect email or password.' : apiErrorMessage(err),
      );
    }
  });

  return (
    <>
      <AuthHeading title="Welcome back" description="Sign in to your Splec workspace." />
      {sp.get('next') && !formError && (
        <Alert variant="info" className="mb-5">
          Please sign in to continue.
        </Alert>
      )}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <Alert variant="danger">{formError}</Alert>}
        <FormField label="Work email" error={errors.email?.message}>
          <Input type="email" autoComplete="email" autoFocus placeholder="you@company.com" leading={<Mail />} {...register('email')} />
        </FormField>
        <FormField
          label="Password"
          error={errors.password?.message}
          labelAside={
            <Link to="/forgot-password" className="text-xs font-medium text-primary hover:underline">
              Forgot password?
            </Link>
          }
        >
          <PasswordInput autoComplete="current-password" placeholder="••••••••••" showIcon {...register('password')} />
        </FormField>
        <Button type="submit" size="lg" className="w-full" loading={isSubmitting} disabled={demo.isPending}>
          Sign in
        </Button>
      </form>
      {demoEnabled && (
        <div className="mt-5 space-y-3">
          <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>
          {demoError && <Alert variant="danger">{demoError}</Alert>}
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full"
            onClick={onDemo}
            loading={demo.isPending}
            disabled={isSubmitting}
            aria-describedby="demo-caption"
          >
            {!demo.isPending && <Sparkles className="text-primary" />}
            Explore the demo company
          </Button>
          <p id="demo-caption" className="text-center text-xs text-muted-foreground">
            Sample data · no sign-up needed
          </p>
        </div>
      )}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Invited by your team? Open the link in your invitation email to join.
      </p>
    </>
  );
}

function MfaStep({ mfaToken, onBack, onDone }: { mfaToken: string; onBack: () => void; onDone: () => void }) {
  const { verifyMfa } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<MfaValues>({ resolver: zodResolver(mfaCodeSchema), defaultValues: { code: '' } });

  useEffect(() => inputRef.current?.focus(), []);

  const onSubmit = handleSubmit(async ({ code }) => {
    setFormError(null);
    try {
      await verifyMfa(mfaToken, code);
      onDone();
    } catch (err) {
      setFormError(
        err instanceof ApiError && (err.status === 401 || err.status === 400)
          ? 'That code didn’t work. Check your authenticator app and try again.'
          : apiErrorMessage(err),
      );
    }
  });

  const { ref, onChange, ...codeField } = register('code');

  return (
    <>
      <div className="mb-6 flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
        <ShieldCheck className="size-5" />
      </div>
      <AuthHeading title="Two-factor authentication" description="Enter the 6-digit code from your authenticator app." />
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <Alert variant="danger">{formError}</Alert>}
        <FormField label="Authentication code" error={errors.code?.message}>
          <Input
            {...codeField}
            ref={(el) => {
              ref(el);
              inputRef.current = el;
            }}
            onChange={(e) => {
              e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
              void onChange(e);
              if (e.target.value.length === 6) void onSubmit();
            }}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="000000"
            className="h-12 text-center font-mono text-xl tracking-[0.5em] placeholder:tracking-[0.5em]"
          />
        </FormField>
        <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
          Verify and sign in
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={onBack} disabled={isSubmitting}>
          <ArrowLeft /> Use a different account
        </Button>
      </form>
    </>
  );
}
