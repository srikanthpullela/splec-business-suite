import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, Building, LogOut } from 'lucide-react';
import { createCompanySchema } from '@splec/shared';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage } from '@/lib/api';
import { fullName } from '@/lib/utils';
import { ElqyraLogo } from '@/components/brand';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { applyApiErrors } from '@/components/ui/form-field';
import { useCreateCompany } from './api';
import { CompanyFields } from './components/CompanyFields';

type FormInput = z.input<typeof createCompanySchema>;
type FormOutput = z.output<typeof createCompanySchema>;

export default function NoCompanyPage() {
  const { session, switchTenant, logout } = useAuth();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const create = useCreateCompany();
  const [formError, setFormError] = useState<string | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const addingAnother = sp.get('new') === '1' && !!session?.tenant;

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(createCompanySchema),
    defaultValues: { name: '', businessType: 'SOFTWARE_DEVELOPMENT', industry: '', country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const { tenantId } = await create.mutateAsync({ ...values, industry: values.industry || undefined });
      await switchTenant(tenantId);
      toast.success(`${values.name} is ready`, { description: 'Your 14-day Professional trial has started.' });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (!applyApiErrors(err, form.setError)) setFormError(apiErrorMessage(err));
    }
  });

  const onJoin = async (tenantId: string, name: string) => {
    setJoining(tenantId);
    try {
      await switchTenant(tenantId);
      toast.success(`Switched to ${name}`);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      toast.error("Couldn't open that company", { description: apiErrorMessage(err) });
    } finally {
      setJoining(null);
    }
  };

  const others = (session?.memberships ?? []).filter((m) => m.status === 'ACTIVE' && m.tenantId !== session?.tenant?.id);
  const name = fullName(session?.user) || session?.user.email || '';

  return (
    <div className="min-h-dvh bg-subtle">
      <header className="flex items-center justify-between px-6 py-5 sm:px-10">
        <ElqyraLogo />
        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-muted-foreground sm:inline">{session?.user.email}</span>
          <Avatar name={name} seed={session?.user.id} size="sm" />
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              await logout();
              navigate('/login', { replace: true });
            }}
          >
            <LogOut /> Sign out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 pb-16 pt-6 sm:pt-10">
        {addingAnother && (
          <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
            <Link to="/dashboard">
              <ArrowLeft /> Back to {session?.tenant?.name}
            </Link>
          </Button>
        )}
        <div className="mb-8 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            {addingAnother ? 'Create another company' : `Welcome${session?.user.firstName ? `, ${session.user.firstName}` : ''}`}
          </h1>
          <p className="text-sm text-muted-foreground">
            {addingAnother
              ? 'Each company gets its own isolated workspace, team, data and subscription.'
              : 'You’re not part of an active company yet. Create one to get started, or open a company you’ve been added to.'}
          </p>
        </div>

        {!addingAnother && others.length > 0 && (
          <Card className="mb-6">
            <CardHeader>
              <CardTitle>Your companies</CardTitle>
              <CardDescription>Open a company you already belong to.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y rounded-lg border">
                {others.map((m) => (
                  <li key={m.tenantId} className="flex items-center gap-3 px-3 py-2.5">
                    <Avatar name={m.tenantName} seed={m.tenantId} shape="square" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{m.tenantName}</p>
                      <p className="truncate text-xs text-muted-foreground">{m.roleName}</p>
                    </div>
                    <Button size="sm" variant="outline" loading={joining === m.tenantId} disabled={!!joining} onClick={() => onJoin(m.tenantId, m.tenantName)}>
                      Open <ArrowRight />
                    </Button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <Card>
          <FormProvider {...form}>
            <form onSubmit={onSubmit} noValidate>
              <CardHeader>
                <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
                  <Building className="size-5" />
                </div>
                <CardTitle>Company details</CardTitle>
                <CardDescription>You can change these later in Company Settings.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {formError && <Alert variant="danger">{formError}</Alert>}
                <CompanyFields />
              </CardContent>
              <CardFooter>
                <Button type="submit" loading={form.formState.isSubmitting}>
                  Create company
                </Button>
              </CardFooter>
            </form>
          </FormProvider>
        </Card>
      </main>
    </div>
  );
}
