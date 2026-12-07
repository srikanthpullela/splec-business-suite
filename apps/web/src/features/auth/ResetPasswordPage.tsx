import type { ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { KeyRound, Link2Off } from 'lucide-react';
import { passwordSchema } from '@splec/shared';
import { apiErrorMessage, ApiError } from '@/lib/api';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { useResetPassword } from './api';
import { AuthHeading, AuthLayout } from './components/AuthLayout';
import { PasswordChecklist } from './components/PasswordChecklist';
import { PasswordInput } from './components/PasswordInput';

const schema = z
  .object({ password: passwordSchema, confirm: z.string().min(1, 'Confirm your new password') })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords don’t match' });
type Values = z.infer<typeof schema>;

export function InvalidLinkState({ title, description, action }: { title: string; description: string; action: ReactNode }) {
  return (
    <div className="space-y-6">
      <div className="flex size-11 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
        <Link2Off className="size-5" />
      </div>
      <AuthHeading title={title} description={description} />
      {action}
    </div>
  );
}

export default function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const navigate = useNavigate();
  const reset = useResetPassword();
  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { password: '', confirm: '' } });

  const onSubmit = handleSubmit(({ password }) =>
    reset.mutate(
      { token, password },
      {
        onSuccess: () => {
          toast.success('Password updated', { description: 'Sign in with your new password.' });
          navigate('/login', { replace: true });
        },
        onError: (err) => applyApiErrors(err, setError),
      },
    ),
  );

  if (token.length < 20) {
    return (
      <AuthLayout>
        <InvalidLinkState
          title="This reset link is invalid"
          description="The link is incomplete or has been mangled by your email client. Request a new one to continue."
          action={
            <Button asChild size="lg" className="w-full">
              <Link to="/forgot-password">Request a new link</Link>
            </Button>
          }
        />
      </AuthLayout>
    );
  }

  const expired = reset.error instanceof ApiError && (reset.error.status === 400 || reset.error.status === 410) && !errors.password;

  return (
    <AuthLayout>
      <div className="mb-6 flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
        <KeyRound className="size-5" />
      </div>
      <AuthHeading title="Choose a new password" description="Make it strong — you’ll use it to sign in to every company you belong to." />
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {reset.isError && !errors.password && (
          <Alert variant="danger" action={expired ? <Link to="/forgot-password" className="text-sm font-medium underline">New link</Link> : undefined}>
            {expired ? 'This reset link has expired or was already used.' : apiErrorMessage(reset.error)}
          </Alert>
        )}
        <FormField label="New password" error={errors.password?.message}>
          <PasswordInput autoComplete="new-password" autoFocus {...register('password')} />
        </FormField>
        <PasswordChecklist value={watch('password')} />
        <FormField label="Confirm new password" error={errors.confirm?.message}>
          <PasswordInput autoComplete="new-password" {...register('confirm')} />
        </FormField>
        <Button type="submit" size="lg" className="w-full" loading={reset.isPending}>
          Update password
        </Button>
      </form>
    </AuthLayout>
  );
}
