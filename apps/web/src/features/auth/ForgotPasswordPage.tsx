import { useState } from 'react';
import { Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Mail, MailCheck, MailX } from 'lucide-react';
import { forgotPasswordSchema } from '@splec/shared';
import { apiErrorMessage } from '@/lib/api';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { useAuthConfig, useForgotPassword } from './api';
import { AuthHeading, AuthLayout } from './components/AuthLayout';

type Values = z.input<typeof forgotPasswordSchema>;

export default function ForgotPasswordPage() {
  const forgot = useForgotPassword();
  const { config } = useAuthConfig();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<Values, unknown, z.output<typeof forgotPasswordSchema>>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = handleSubmit((values) =>
    forgot.mutate(values, {
      onSuccess: () => setSentTo(values.email),
      onError: (err) => applyApiErrors(err, setError),
    }),
  );

  return (
    <AuthLayout>
      {sentTo && !config.emailEnabled ? (
        <div className="space-y-6" role="status">
          <div className="flex size-11 items-center justify-center rounded-xl bg-warning/14 text-warning">
            <MailX className="size-5" />
          </div>
          <AuthHeading
            title="We can’t email you a link"
            description="Email delivery isn't configured on this server yet — ask your company admin or the platform admin to reset your password."
          />
          <Button asChild variant="outline" size="lg" className="w-full">
            <Link to="/login">
              <ArrowLeft /> Back to sign in
            </Link>
          </Button>
        </div>
      ) : sentTo ? (
        <div className="space-y-6">
          <div className="flex size-11 items-center justify-center rounded-xl bg-success/12 text-success">
            <MailCheck className="size-5" />
          </div>
          <AuthHeading
            title="Check your inbox"
            description={
              <>
                If an account exists for <span className="font-medium text-foreground">{sentTo}</span>, we’ve sent a link to
                reset your password. The link expires in 1 hour.
              </>
            }
          />
          <div className="flex flex-col gap-2">
            <Button asChild variant="outline" size="lg">
              <Link to="/login">
                <ArrowLeft /> Back to sign in
              </Link>
            </Button>
            <Button variant="ghost" onClick={() => setSentTo(null)}>
              Use a different email
            </Button>
          </div>
        </div>
      ) : (
        <>
          <AuthHeading title="Reset your password" description="Enter your work email and we’ll send you a reset link." />
          <form onSubmit={onSubmit} noValidate className="space-y-4">
            {forgot.isError && !errors.email && <Alert variant="danger">{apiErrorMessage(forgot.error)}</Alert>}
            <FormField label="Work email" error={errors.email?.message}>
              <Input type="email" autoComplete="email" autoFocus placeholder="you@company.com" leading={<Mail />} {...register('email')} />
            </FormField>
            <Button type="submit" size="lg" className="w-full" loading={forgot.isPending}>
              Send reset link
            </Button>
            <Button asChild variant="ghost" className="w-full">
              <Link to="/login">
                <ArrowLeft /> Back to sign in
              </Link>
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
