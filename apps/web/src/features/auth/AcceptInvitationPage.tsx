import { Link, useNavigate, useParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { isPast, parseISO } from 'date-fns';
import { MailOpen } from 'lucide-react';
import { passwordSchema, type TokenResponse } from '@splec/shared';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAcceptInvitation, useInvitation, type InvitationDetails } from './api';
import { AuthHeading, AuthLayout } from './components/AuthLayout';
import { PasswordChecklist } from './components/PasswordChecklist';
import { PasswordInput } from './components/PasswordInput';
import { InvalidLinkState } from './ResetPasswordPage';

const newUserSchema = z.object({
  firstName: z.string().trim().min(1, 'Required').max(80),
  lastName: z.string().trim().min(1, 'Required').max(80),
  password: passwordSchema,
});
const existingUserSchema = z.object({ password: z.string().min(1, 'Enter your password').max(200) });

export default function AcceptInvitationPage() {
  const { token = '' } = useParams();
  const invite = useInvitation(token);
  const accept = useAcceptInvitation(token);
  const { signInWithToken } = useAuth();
  const navigate = useNavigate();

  const onAccepted = async (tokenRes: TokenResponse, inv: InvitationDetails) => {
    await signInWithToken(tokenRes);
    toast.success(`You’ve joined ${inv.tenantName}`, { description: `Signed in as ${inv.roleName}.` });
    navigate('/dashboard', { replace: true });
  };

  if (invite.isLoading) {
    return (
      <AuthLayout>
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-10 w-full" />
        </div>
      </AuthLayout>
    );
  }

  const inv = invite.data;
  if (invite.error || !inv || isPast(parseISO(inv.expiresAt))) {
    const status = invite.error instanceof ApiError ? invite.error.status : undefined;
    const expired = (!!inv && isPast(parseISO(inv.expiresAt))) || status === 410;
    return (
      <AuthLayout>
        <InvalidLinkState
          title={expired ? 'This invitation has expired' : 'This invitation isn’t valid'}
          description={
            expired
              ? 'Ask the person who invited you to send a new invitation.'
              : status === 404 || status === 400 || status === undefined
                ? 'It may have been revoked or already accepted. Ask your company admin for a new invitation.'
                : apiErrorMessage(invite.error)
          }
          action={
            <Button asChild size="lg" variant="outline" className="w-full">
              <Link to="/login">Go to sign in</Link>
            </Button>
          }
        />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="mb-6 flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
        <MailOpen className="size-5" />
      </div>
      <AuthHeading
        title={`Join ${inv.tenantName}`}
        description={
          inv.invitedByName ? `${inv.invitedByName} invited you to collaborate on Splec.` : 'You’ve been invited to collaborate on Splec.'
        }
      />
      <div className="mb-6 flex items-center gap-3 rounded-xl border bg-subtle p-3.5">
        <Avatar name={inv.tenantName} size="lg" shape="square" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{inv.tenantName}</p>
          <p className="truncate text-xs text-muted-foreground">{inv.email}</p>
        </div>
        <Badge variant="default">{inv.roleName}</Badge>
      </div>
      {accept.isError && !(accept.error instanceof ApiError && accept.error.status === 400) && (
        <Alert variant="danger" className="mb-4">
          {accept.error instanceof ApiError && accept.error.status === 401
            ? 'That password is incorrect.'
            : apiErrorMessage(accept.error)}
        </Alert>
      )}
      {inv.userExists ? (
        <ExistingUserForm
          email={inv.email}
          pending={accept.isPending}
          onSubmit={(values) => accept.mutateAsync(values).then((t) => onAccepted(t, inv))}
        />
      ) : (
        <NewUserForm pending={accept.isPending} onSubmit={(values) => accept.mutateAsync(values).then((t) => onAccepted(t, inv))} />
      )}
      <p className="mt-5 text-center text-xs text-muted-foreground">Invitation expires {formatDate(inv.expiresAt)}.</p>
    </AuthLayout>
  );
}

function NewUserForm({ pending, onSubmit }: { pending: boolean; onSubmit: (v: z.infer<typeof newUserSchema>) => Promise<unknown> }) {
  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm<z.infer<typeof newUserSchema>>({
    resolver: zodResolver(newUserSchema),
    defaultValues: { firstName: '', lastName: '', password: '' },
  });
  const submit = handleSubmit(async (v) => {
    try {
      await onSubmit(v);
    } catch (err) {
      applyApiErrors(err, setError);
    }
  });
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="First name" error={errors.firstName?.message}>
          <Input autoComplete="given-name" autoFocus {...register('firstName')} />
        </FormField>
        <FormField label="Last name" error={errors.lastName?.message}>
          <Input autoComplete="family-name" {...register('lastName')} />
        </FormField>
      </div>
      <FormField label="Create a password" error={errors.password?.message}>
        <PasswordInput autoComplete="new-password" {...register('password')} />
      </FormField>
      <PasswordChecklist value={watch('password')} />
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        Accept invitation
      </Button>
    </form>
  );
}

function ExistingUserForm({
  email,
  pending,
  onSubmit,
}: {
  email: string;
  pending: boolean;
  onSubmit: (v: z.infer<typeof existingUserSchema>) => Promise<unknown>;
}) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<z.infer<typeof existingUserSchema>>({
    resolver: zodResolver(existingUserSchema),
    defaultValues: { password: '' },
  });
  const submit = handleSubmit(async (v) => {
    try {
      await onSubmit(v);
    } catch (err) {
      applyApiErrors(err, setError);
    }
  });
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <p className="text-sm text-muted-foreground">
        You already have a Splec account. Enter your password to add this company to it.
      </p>
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <FormField
        label="Password"
        error={errors.password?.message}
        labelAside={
          <Link to={`/forgot-password`} className="text-xs font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        }
      >
        <PasswordInput autoComplete="current-password" autoFocus {...register('password')} />
      </FormField>
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        Accept and sign in
      </Button>
    </form>
  );
}
