import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, Building, Check, Lock, UserRound } from 'lucide-react';
import { registerSchema } from '@splec/shared';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { applyApiErrors, FieldError, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthConfig } from './api';
import { AuthHeading, AuthLayout } from './components/AuthLayout';
import { CompanyFields } from './components/CompanyFields';
import { PasswordChecklist } from './components/PasswordChecklist';
import { PasswordInput } from './components/PasswordInput';

const formSchema = registerSchema.extend({
  acceptTerms: z.boolean().refine((v) => v, { message: 'Please accept the terms to continue' }),
});
type FormInput = z.input<typeof formSchema>;
type FormOutput = z.output<typeof formSchema>;

const COMPANY_FIELDS = [
  'company.name',
  'company.businessType',
  'company.industry',
  'company.country',
  'company.currency',
  'company.timezone',
] as const;

const STEPS = [
  { id: 1, label: 'Your company', icon: Building },
  { id: 2, label: 'Your account', icon: UserRound },
] as const;

export default function RegisterPage() {
  const { register: registerAccount } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2>(1);
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(formSchema),
    mode: 'onTouched',
    defaultValues: {
      company: {
        name: '',
        businessType: 'SOFTWARE_DEVELOPMENT',
        industry: '',
        country: 'IN',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
      owner: { firstName: '', lastName: '', email: '', password: '' },
      acceptTerms: false,
    },
  });
  const {
    register,
    handleSubmit,
    trigger,
    setError,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = form;

  const next = async () => {
    const ok = await trigger([...COMPANY_FIELDS]);
    if (ok) {
      setStep(2);
      setFormError(null);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const { acceptTerms: _accepted, ...rest } = values;
    try {
      const session = await registerAccount({
        ...rest,
        company: { ...rest.company, industry: rest.company.industry || undefined },
        acceptTerms: true,
      });
      toast.success(`Welcome to Elqyra, ${session.user.firstName}!`, {
        description: session.subscription?.status === 'TRIALING'
          ? `Your ${session.subscription.planName} trial has started.`
          : 'Your workspace is ready.',
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError('owner.email', { type: 'server', message: 'An account with this email already exists.' });
        setFormError(null);
        return;
      }
      if (applyApiErrors(err, setError)) {
        if (err instanceof ApiError && err.fieldIssues.some((i) => i.path.startsWith('company.'))) setStep(1);
        return;
      }
      setFormError(apiErrorMessage(err));
    }
  }, (errs) => {
    if (errs.company) setStep(1);
  });

  const { config } = useAuthConfig();
  const password = watch('owner.password') ?? '';
  const accepted = watch('acceptTerms');

  if (!config.registrationEnabled) {
    return (
      <AuthLayout>
        <div className="mb-6 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <Lock className="size-5" />
        </div>
        <AuthHeading
          title="Sign-ups are closed"
          description="New company registration isn’t open on this server. If your team already uses Elqyra, ask your company admin to invite you."
        />
        <Alert variant="info" className="mb-6">
          Already invited? Open the link in your invitation email to join your company.
        </Alert>
        <Button asChild size="lg" className="w-full">
          <Link to="/login">Go to sign in</Link>
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      wide
      aside={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <ol className="mb-8 flex items-center gap-3" aria-label="Registration progress">
        {STEPS.map((s, i) => {
          const done = step > s.id;
          const active = step === s.id;
          return (
            <li key={s.id} className="flex flex-1 items-center gap-3" aria-current={active ? 'step' : undefined}>
              <span
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-colors',
                  done && 'border-primary bg-primary text-primary-foreground',
                  active && 'border-primary text-primary ring-4 ring-primary/15',
                  !done && !active && 'text-muted-foreground',
                )}
              >
                {done ? <Check className="size-3.5" strokeWidth={3} /> : s.id}
              </span>
              <span className={cn('text-sm font-medium', !active && !done && 'text-muted-foreground')}>{s.label}</span>
              {i < STEPS.length - 1 && <span aria-hidden className={cn('h-px flex-1', done ? 'bg-primary' : 'bg-border')} />}
            </li>
          );
        })}
      </ol>

      <FormProvider {...form}>
        <form onSubmit={onSubmit} noValidate>
          {step === 1 ? (
            <div className="space-y-6">
              <AuthHeading
                title="Set up your company"
                description="Start a free 14-day Professional trial. No credit card required."
              />
              <CompanyFields prefix="company." />
              <Button type="button" size="lg" className="w-full" onClick={next}>
                Continue <ArrowRight />
              </Button>
            </div>
          ) : (
            <div className="space-y-5">
              <AuthHeading title="Create your account" description="You’ll be the owner of this company workspace." />
              {formError && <Alert variant="danger">{formError}</Alert>}
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="First name" required error={errors.owner?.firstName?.message}>
                  <Input autoComplete="given-name" autoFocus {...register('owner.firstName')} />
                </FormField>
                <FormField label="Last name" required error={errors.owner?.lastName?.message}>
                  <Input autoComplete="family-name" {...register('owner.lastName')} />
                </FormField>
              </div>
              <FormField label="Work email" required error={errors.owner?.email?.message}>
                <Input type="email" autoComplete="email" placeholder="you@company.com" {...register('owner.email')} />
              </FormField>
              <FormField label="Password" required error={errors.owner?.password?.message}>
                <PasswordInput autoComplete="new-password" {...register('owner.password')} />
              </FormField>
              <PasswordChecklist value={password} />
              <div className="space-y-1.5">
                <div className="flex items-start gap-2.5">
                  <Checkbox
                    id="accept-terms"
                    checked={!!accepted}
                    onCheckedChange={(v) => setValue('acceptTerms', v === true, { shouldValidate: true })}
                    aria-invalid={errors.acceptTerms ? true : undefined}
                    aria-describedby={errors.acceptTerms ? 'accept-terms-err' : undefined}
                    className="mt-0.5"
                  />
                  <Label htmlFor="accept-terms" className="text-sm font-normal leading-snug text-muted-foreground">
                    I agree to the{' '}
                    <a href="/terms" target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-2 hover:underline">
                      Terms of Service
                    </a>{' '}
                    and{' '}
                    <a href="/privacy" target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-2 hover:underline">
                      Privacy Policy
                    </a>
                    .
                  </Label>
                </div>
                <FieldError id="accept-terms-err" message={errors.acceptTerms?.message} />
              </div>
              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
                <Button type="button" variant="outline" size="lg" onClick={() => setStep(1)} disabled={isSubmitting}>
                  <ArrowLeft /> Back
                </Button>
                <Button type="submit" size="lg" className="flex-1" loading={isSubmitting}>
                  Create workspace
                </Button>
              </div>
            </div>
          )}
        </form>
      </FormProvider>
    </AuthLayout>
  );
}
