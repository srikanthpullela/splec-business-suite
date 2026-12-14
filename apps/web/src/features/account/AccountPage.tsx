import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Copy, LogOut, MonitorSmartphone, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import { mfaCodeSchema, passwordSchema } from '@splec/shared';
import { useSession, useAuth } from '@/lib/auth';
import { apiErrorMessage, ApiError } from '@/lib/api';
import { fullName } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { PasswordChecklist } from '@/features/auth/components/PasswordChecklist';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import { useResendVerification } from '@/features/auth/api';
import { useChangePassword, useDisableMfa, useEnableMfa, useMfaSetup, useSendSecondaryEmailTest, useUpdateProfile } from './api';

export default function AccountPage() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Account settings" description="Manage your personal profile and how you sign in. These settings apply across all your companies." />
      <div className="space-y-10">
        <Section id="profile" title="Profile" description="Your name as teammates see it across Elqyra.">
          <ProfileCard />
        </Section>
        <Section id="security" title="Password" description="Use a strong password you don’t use anywhere else.">
          <PasswordCard />
        </Section>
        <Section id="mfa" title="Two-factor authentication" description="Add a second step at sign-in with an authenticator app.">
          <MfaCard />
        </Section>
        <Section id="sessions" title="Sessions" description="Where you’re signed in.">
          <SessionsCard />
        </Section>
      </div>
    </div>
  );
}

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="grid scroll-mt-24 gap-4 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8">
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="text-sm font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div>{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
const profileSchema = z.object({
  firstName: z.string().trim().min(1, 'Required').max(80),
  lastName: z.string().trim().min(1, 'Required').max(80),
  secondaryEmail: z.union([z.literal(''), z.email('Enter a valid email address').max(254)]),
});
type ProfileValues = z.infer<typeof profileSchema>;

function ProfileCard() {
  const session = useSession();
  const { user } = session;
  const update = useUpdateProfile();
  const resend = useResendVerification();
  const sendTest = useSendSecondaryEmailTest();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isDirty, dirtyFields },
  } = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: { firstName: user.firstName, lastName: user.lastName, secondaryEmail: user.secondaryEmail ?? '' },
  });

  useEffect(() => reset({ firstName: user.firstName, lastName: user.lastName, secondaryEmail: user.secondaryEmail ?? '' }), [user.firstName, user.lastName, user.secondaryEmail, reset]);

  const onSubmit = handleSubmit((values) =>
    update.mutate({ ...values, secondaryEmail: values.secondaryEmail.trim() || null }, {
      onSuccess: () => toast.success('Profile updated'),
      onError: (err) => {
        if (!applyApiErrors(err, setError)) toast.error("Couldn't update profile", { description: apiErrorMessage(err) });
      },
    }),
  );

  return (
    <Card>
      <form onSubmit={onSubmit} noValidate>
        <CardContent className="space-y-5 pt-5">
          <div className="flex items-center gap-4">
            <Avatar name={fullName(user)} src={user.avatarUrl} seed={user.id} size="xl" />
            <div className="min-w-0">
              <p className="truncate font-medium">{fullName(user)}</p>
              <p className="truncate text-sm text-muted-foreground">{user.email}</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="First name" error={errors.firstName?.message}>
              <Input autoComplete="given-name" {...register('firstName')} />
            </FormField>
            <FormField label="Last name" error={errors.lastName?.message}>
              <Input autoComplete="family-name" {...register('lastName')} />
            </FormField>
          </div>
          <FormField
            label="Email"
            description={user.emailVerified ? 'Your sign-in email. Contact support to change it.' : undefined}
            labelAside={user.emailVerified ? <Badge variant="success" dot>Verified</Badge> : <Badge variant="warning" dot>Not verified</Badge>}
          >
            <Input value={user.email} readOnly disabled />
          </FormField>
          <FormField
            label="Secondary email"
            error={errors.secondaryEmail?.message}
            description="We email ticket details here when a ticket assigned to you, or reported by you with no assignee yet, is created or updated. The address is not verified, so check it carefully. Leave blank to turn these emails off."
            labelAside={
              user.secondaryEmail ? (
                <Button
                  size="sm"
                  variant="link"
                  loading={sendTest.isPending}
                  disabled={!!dirtyFields.secondaryEmail}
                  title={dirtyFields.secondaryEmail ? 'Save your changes first' : undefined}
                  onClick={() =>
                    sendTest.mutate(undefined, {
                      onSuccess: ({ sentTo }) => toast.success('Test email sent', { description: `Check ${sentTo}, including spam.` }),
                      onError: (err) => toast.error("Couldn't send the test email", { description: apiErrorMessage(err) }),
                    })
                  }
                >
                  Send test email
                </Button>
              ) : undefined
            }
          >
            <Input type="email" autoComplete="email" placeholder="you@example.com" {...register('secondaryEmail', { setValueAs: (value: string) => value.trim() })} />
          </FormField>
          {!user.emailVerified && (
            <Alert
              variant="warning"
              title="Verify your email address"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  loading={resend.isPending}
                  disabled={resend.isSuccess}
                  onClick={() =>
                    resend.mutate(undefined, {
                      onSuccess: () => toast.success('Verification email sent'),
                      onError: (err) => toast.error("Couldn't send email", { description: apiErrorMessage(err) }),
                    })
                  }
                >
                  {resend.isSuccess ? 'Sent' : 'Resend'}
                </Button>
              }
            >
              Some features, like inviting teammates, may require a verified email.
            </Alert>
          )}
        </CardContent>
        <CardFooter>
          <Button type="button" variant="ghost" disabled={!isDirty || update.isPending} onClick={() => reset()}>
            Cancel
          </Button>
          <Button type="submit" disabled={!isDirty} loading={update.isPending}>
            Save changes
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------------
const passwordFormSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password').max(200),
    newPassword: passwordSchema,
    confirm: z.string().min(1, 'Confirm your new password'),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords don’t match' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'Choose a different password' });
type PasswordValues = z.infer<typeof passwordFormSchema>;

function PasswordCard() {
  const change = useChangePassword();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setError,
    formState: { errors },
  } = useForm<PasswordValues>({
    resolver: zodResolver(passwordFormSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });

  const onSubmit = handleSubmit(({ currentPassword, newPassword }) =>
    change.mutate(
      { currentPassword, newPassword },
      {
        onSuccess: () => {
          toast.success('Password changed', { description: 'Other devices may need to sign in again.' });
          reset();
        },
        onError: (err) => {
          if (err instanceof ApiError && (err.status === 401 || err.code === 'INVALID_PASSWORD' || err.code === 'INVALID_CREDENTIALS')) {
            setError('currentPassword', { type: 'server', message: 'Current password is incorrect' });
            return;
          }
          if (!applyApiErrors(err, setError)) toast.error("Couldn't change password", { description: apiErrorMessage(err) });
        },
      },
    ),
  );

  return (
    <Card>
      <form onSubmit={onSubmit} noValidate>
        <CardContent className="space-y-4 pt-5">
          <input type="text" autoComplete="username" hidden readOnly />
          <FormField label="Current password" error={errors.currentPassword?.message}>
            <PasswordInput autoComplete="current-password" {...register('currentPassword')} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="New password" error={errors.newPassword?.message}>
              <PasswordInput autoComplete="new-password" {...register('newPassword')} />
            </FormField>
            <FormField label="Confirm new password" error={errors.confirm?.message}>
              <PasswordInput autoComplete="new-password" {...register('confirm')} />
            </FormField>
          </div>
          <PasswordChecklist value={watch('newPassword')} />
        </CardContent>
        <CardFooter>
          <Button type="submit" loading={change.isPending}>
            Update password
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------------
type CodeValues = z.infer<typeof mfaCodeSchema>;

function CodeInput(props: ComponentProps<typeof Input>) {
  return (
    <Input
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      placeholder="000000"
      className="h-11 max-w-48 text-center font-mono text-lg tracking-[0.4em]"
      {...props}
    />
  );
}

function MfaCard() {
  const { user } = useSession();
  const setup = useMfaSetup();
  const enable = useEnableMfa();
  const [disableOpen, setDisableOpen] = useState(false);
  const form = useForm<CodeValues>({ resolver: zodResolver(mfaCodeSchema), defaultValues: { code: '' } });

  if (user.mfaEnabled) {
    return (
      <Card>
        <CardContent className="flex flex-col gap-4 pt-5 sm:flex-row sm:items-center">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-success/12 text-success">
            <ShieldCheck className="size-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="flex items-center gap-2 font-medium">
              Authenticator app <Badge variant="success" dot>Enabled</Badge>
            </p>
            <p className="text-sm text-muted-foreground">You’ll be asked for a 6-digit code each time you sign in.</p>
          </div>
          <Button variant="outline" onClick={() => setDisableOpen(true)}>
            <ShieldOff /> Disable
          </Button>
        </CardContent>
        <DisableMfaDialog open={disableOpen} onOpenChange={setDisableOpen} />
      </Card>
    );
  }

  const onEnable = form.handleSubmit(({ code }) =>
    enable.mutate(code, {
      onSuccess: () => {
        toast.success('Two-factor authentication enabled');
        setup.reset();
        form.reset();
      },
      onError: (err) => {
        if (err instanceof ApiError && (err.status === 400 || err.status === 401)) {
          form.setError('code', { type: 'server', message: 'That code didn’t match. Try the latest one.' });
        } else toast.error("Couldn't enable 2FA", { description: apiErrorMessage(err) });
      },
    }),
  );

  if (!setup.data) {
    return (
      <Card>
        <CardContent className="flex flex-col gap-4 pt-5 sm:flex-row sm:items-center">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Smartphone className="size-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="flex items-center gap-2 font-medium">
              Authenticator app <Badge variant="neutral">Off</Badge>
            </p>
            <p className="text-sm text-muted-foreground">
              Works with Google Authenticator, 1Password, Authy, Microsoft Authenticator and others.
            </p>
            {setup.isError && <p className="pt-1 text-sm text-destructive">{apiErrorMessage(setup.error)}</p>}
          </div>
          <Button onClick={() => setup.mutate()} loading={setup.isPending}>
            Set up 2FA
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { secret, qrCodeDataUrl } = setup.data;
  return (
    <Card>
      <form onSubmit={onEnable} noValidate>
        <CardContent className="space-y-5 pt-5">
          <ol className="space-y-5">
            <li className="space-y-3">
              <p className="text-sm font-medium">1. Scan this QR code with your authenticator app</p>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div className="flex size-44 shrink-0 items-center justify-center rounded-xl border bg-white p-2">
                  {qrCodeDataUrl ? (
                    <img src={qrCodeDataUrl} alt="QR code for your authenticator app" className="size-full" />
                  ) : (
                    <Skeleton className="size-full" />
                  )}
                </div>
                <div className="min-w-0 space-y-1.5 text-sm">
                  <p className="text-muted-foreground">Can’t scan? Enter this key manually:</p>
                  <div className="flex items-center gap-2">
                    <code className="break-all rounded-md bg-muted px-2 py-1 font-mono text-xs">{secret}</code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Copy setup key"
                      onClick={() =>
                        navigator.clipboard
                          ?.writeText(secret)
                          .then(() => toast.success('Setup key copied'))
                          .catch(() => toast.error('Copy failed'))
                      }
                    >
                      <Copy />
                    </Button>
                  </div>
                </div>
              </div>
            </li>
            <li className="space-y-3">
              <p className="text-sm font-medium">2. Enter the 6-digit code it shows</p>
              <FormField error={form.formState.errors.code?.message}>
                <CodeInput aria-label="Authentication code" autoFocus {...form.register('code')} />
              </FormField>
            </li>
          </ol>
        </CardContent>
        <CardFooter>
          <Button type="button" variant="ghost" onClick={() => setup.reset()} disabled={enable.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={enable.isPending}>
            Verify and enable
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function DisableMfaDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const disable = useDisableMfa();
  const form = useForm<CodeValues>({ resolver: zodResolver(mfaCodeSchema), defaultValues: { code: '' } });
  const onSubmit = form.handleSubmit(({ code }) =>
    disable.mutate(code, {
      onSuccess: () => {
        toast.success('Two-factor authentication disabled');
        onOpenChange(false);
        form.reset();
      },
      onError: (err) => {
        if (err instanceof ApiError && (err.status === 400 || err.status === 401)) {
          form.setError('code', { type: 'server', message: 'That code didn’t match.' });
        } else toast.error("Couldn't disable 2FA", { description: apiErrorMessage(err) });
      },
    }),
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !disable.isPending && onOpenChange(o)}>
      <DialogContent size="sm">
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>Disable two-factor authentication?</DialogTitle>
            <DialogDescription>Your account will be protected by your password only. Enter a current code to confirm.</DialogDescription>
          </DialogHeader>
          <FormField label="Authentication code" error={form.formState.errors.code?.message}>
            <CodeInput autoFocus {...form.register('code')} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={disable.isPending}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" loading={disable.isPending}>
              Disable 2FA
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
function SessionsCard() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-5 sm:flex-row sm:items-center">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
          <MonitorSmartphone className="size-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex items-center gap-2 font-medium">
            This device <Badge variant="success" dot>Active now</Badge>
          </p>
          <p className="text-sm text-muted-foreground">
            Changing your password may sign out your other sessions. A full list of devices with remote sign-out is planned for a
            future release.
          </p>
        </div>
        <Button
          variant="outline"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await logout();
            navigate('/login', { replace: true });
          }}
        >
          <LogOut /> Sign out
        </Button>
      </CardContent>
    </Card>
  );
}
