import { Link } from 'react-router';
import { ArrowRight, Building2, Check, FilePlus2, FolderPlus, Plug, Rocket, UserPlus, X, Zap, Target } from 'lucide-react';
import type { DashboardOnboarding, PermissionKey } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { ProgressBar, WidgetCard } from './widget';

interface Step {
  key: keyof DashboardOnboarding;
  title: string;
  description: string;
  href: string;
  cta: string;
  icon: typeof UserPlus;
  perms: PermissionKey[];
}

const STEPS: Step[] = [
  { key: 'teamInvited', title: 'Invite your team', description: 'Bring managers and employees into the workspace.', href: '/people/employees?new=1', cta: 'Invite', icon: UserPlus, perms: ['employees.invite'] },
  { key: 'clientAdded', title: 'Add your first client', description: 'Keep contacts, GSTIN and billing details in one place.', href: '/crm/clients?new=1', cta: 'Add client', icon: Building2, perms: ['clients.create'] },
  { key: 'projectCreated', title: 'Create a project', description: 'Plan milestones and track tasks for delivery.', href: '/projects?new=1', cta: 'Create', icon: FolderPlus, perms: ['projects.create'] },
  { key: 'invoiceCreated', title: 'Create an invoice', description: 'GST-ready invoices with payment tracking.', href: '/finance/invoices/new', cta: 'Create', icon: FilePlus2, perms: ['invoices.create'] },
  { key: 'integrationConnected', title: 'Connect an integration', description: 'Payments, email, accounting and more.', href: '/integrations', cta: 'Browse', icon: Plug, perms: ['integrations.manage'] },
];

/** Steps visible to this user (data available + permission to act). */
export function onboardingSteps(data: DashboardOnboarding, can: (...p: PermissionKey[]) => boolean) {
  return STEPS.filter((s) => data[s.key] !== null && can(...s.perms)).map((s) => ({ ...s, done: !!data[s.key] }));
}

export function OnboardingCard({ data, onDismiss, className }: { data: DashboardOnboarding; onDismiss: () => void; className?: string }) {
  const { can } = useAuth();
  const steps = onboardingSteps(data, can);
  const done = steps.filter((s) => s.done).length;
  if (!steps.length || done === steps.length) return null;
  return (
    <Card className={cn('relative overflow-hidden', className)}>
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-24 size-64 rounded-full bg-primary/10 blur-3xl" />
      <div className="relative flex flex-col gap-5 p-5 lg:flex-row lg:items-start">
        <div className="space-y-3 lg:w-72 lg:shrink-0">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
            <Rocket className="size-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold">Set up your workspace</h2>
            <p className="text-sm text-muted-foreground">A few steps to get the most out of Elqyra. This list updates as you go.</p>
          </div>
          <div className="space-y-1.5">
            <ProgressBar value={(done / steps.length) * 100} tone="success" label="Setup progress" />
            <p className="text-xs text-muted-foreground">
              {done} of {steps.length} complete
            </p>
          </div>
        </div>
        <ol className="grid flex-1 gap-2 sm:grid-cols-2">
          {steps.map((s) => (
            <li key={s.key} className={cn('flex items-start gap-3 rounded-lg border p-3', s.done ? 'bg-subtle' : 'bg-card')}>
              <span
                className={cn(
                  'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full',
                  s.done ? 'bg-success text-success-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                {s.done ? <Check className="size-4" /> : <s.icon className="size-3.5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm font-medium', s.done && 'text-muted-foreground line-through')}>{s.title}</p>
                <p className="text-xs text-muted-foreground">{s.description}</p>
              </div>
              {!s.done && (
                <Button asChild size="sm" variant="outline" className="shrink-0">
                  <Link to={s.href}>{s.cta}</Link>
                </Button>
              )}
            </li>
          ))}
        </ol>
      </div>
      <Button variant="ghost" size="icon-sm" className="absolute right-2 top-2" onClick={onDismiss} aria-label="Hide setup checklist">
        <X />
      </Button>
    </Card>
  );
}

const ACTIONS: { label: string; description: string; href: string; icon: typeof UserPlus; perms: PermissionKey[] }[] = [
  { label: 'New project', description: 'Plan delivery', href: '/projects?new=1', icon: FolderPlus, perms: ['projects.create'] },
  { label: 'Add lead', description: 'Capture an opportunity', href: '/crm/leads?new=1', icon: Target, perms: ['leads.create'] },
  { label: 'Create invoice', description: 'Bill a client', href: '/finance/invoices/new', icon: FilePlus2, perms: ['invoices.create'] },
  { label: 'Invite teammate', description: 'Grow your team', href: '/people/employees?new=1', icon: UserPlus, perms: ['employees.invite'] },
];

export function QuickActionsCard({ className }: { className?: string }) {
  const { can } = useAuth();
  const actions = ACTIONS.filter((a) => can(...a.perms));
  if (!actions.length) return null;
  return (
    <WidgetCard title={<span className="flex items-center gap-2"><Zap className="size-4 text-primary" /> Quick actions</span>} className={className}>
      <div className="grid gap-2">
        {actions.map((a) => (
          <Link
            key={a.label}
            to={a.href}
            className="group flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-2"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
              <a.icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{a.label}</p>
              <p className="text-xs text-muted-foreground">{a.description}</p>
            </div>
            <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </Link>
        ))}
      </div>
    </WidgetCard>
  );
}
