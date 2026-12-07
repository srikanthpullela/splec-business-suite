import { useEffect, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router';
import { Eye, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { ApiError } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import AccountPage from '@/features/account/AccountPage';
import { usePortalMe, usePortalTask } from './api';
import { PortalShell } from './layout/PortalShell';
import { PortalContext, brandPalette, usePortalTitle } from './lib';
import InvoiceDetailPage from './pages/InvoiceDetailPage';
import InvoicesPage from './pages/InvoicesPage';
import OverviewPage from './pages/OverviewPage';
import ProjectDetailPage from './pages/ProjectDetailPage';
import ProjectsPage from './pages/ProjectsPage';
import QuoteDetailPage from './pages/QuoteDetailPage';
import QuotesPage from './pages/QuotesPage';
import SupportPage from './pages/SupportPage';

/**
 * Client portal — mounted at `/portal/*`. External customers (`portal.access`) see only what their
 * service provider has shared with them: projects, deliverables, invoices, quotes and support requests.
 */
export default function PortalApp() {
  const { can } = useAuth();
  if (!can('portal.access')) return <StaffNotice />;
  return <PortalGate />;
}

function PortalGate() {
  const { can } = useAuth();
  const me = usePortalMe();

  if (me.isLoading) return <PortalLoading />;
  if (me.error || !me.data) {
    const noAccess = me.error instanceof ApiError && me.error.code === 'NO_PORTAL_ACCESS';
    if (noAccess && can('dashboard.view')) return <StaffNotice />;
    if (noAccess) return <NoAccess />;
    return (
      <Centered>
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      </Centered>
    );
  }

  const quotes = me.data.features.quotes;
  return (
    <PortalContext.Provider value={me.data}>
      <BrandTheme color={me.data.company.brandColor} />
      <Routes>
        <Route element={<PortalShell />}>
          <Route index element={<OverviewPage />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="projects/:id" element={<ProjectDetailPage />} />
          <Route path="invoices" element={<InvoicesPage />} />
          <Route path="invoices/:id" element={<InvoiceDetailPage />} />
          <Route path="quotes" element={quotes ? <QuotesPage /> : <Navigate to="/portal" replace />} />
          <Route path="quotes/:id" element={quotes ? <QuoteDetailPage /> : <Navigate to="/portal" replace />} />
          <Route path="support" element={<SupportPage />} />
          <Route path="tasks/:id" element={<TaskRedirect />} />
          <Route path="account" element={<PortalAccount />} />
          <Route path="*" element={<PortalNotFound />} />
        </Route>
      </Routes>
    </PortalContext.Provider>
  );
}

/** Applies the company's brand colour to the whole document (including dialogs rendered in portals). */
function BrandTheme({ color }: { color: string | null }) {
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    const palette = brandPalette(color, resolvedTheme);
    if (!palette) return;
    const root = document.documentElement;
    const vars: Record<string, string> = {
      '--primary': palette.primary,
      '--primary-foreground': palette.foreground,
      '--ring': palette.primary,
      '--primary-soft': `color-mix(in oklab, ${palette.primary} ${resolvedTheme === 'dark' ? 22 : 11}%, var(--background))`,
      '--primary-soft-foreground': `color-mix(in oklab, ${palette.primary} 75%, var(--foreground))`,
    };
    const previous = Object.keys(vars).map((k) => [k, root.style.getPropertyValue(k)] as const);
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    return () => {
      for (const [k, v] of previous) {
        if (v) root.style.setProperty(k, v);
        else root.style.removeProperty(k);
      }
    };
  }, [color, resolvedTheme]);
  return null;
}

/** `/portal/tasks/:id` (notification links) → the task drawer on its project or support page. */
function TaskRedirect() {
  const { id } = useParams<{ id: string }>();
  const q = usePortalTask(id);
  const navigate = useNavigate();
  useEffect(() => {
    if (!q.data) return;
    navigate(q.data.isRequest ? `/portal/support?task=${q.data.id}` : `/portal/projects/${q.data.projectId}?task=${q.data.id}`, { replace: true });
  }, [q.data, navigate]);
  if (q.error) {
    return (
      <Card>
        <EmptyState
          title="This item isn’t available"
          description="It may no longer be shared with you."
          action={
            <Button asChild variant="outline">
              <Link to="/portal">Back to overview</Link>
            </Button>
          }
        />
      </Card>
    );
  }
  return <Skeleton className="h-40 w-full rounded-xl" />;
}

function PortalAccount() {
  usePortalTitle('Account');
  return <AccountPage />;
}

function PortalNotFound() {
  usePortalTitle('Page not found');
  return (
    <Card>
      <EmptyState
        title="Page not found"
        description="The page you’re looking for doesn’t exist or has moved."
        action={
          <Button asChild variant="outline">
            <Link to="/portal">Back to overview</Link>
          </Button>
        }
      />
    </Card>
  );
}

function PortalLoading() {
  return (
    <div className="min-h-dvh bg-subtle" aria-busy="true">
      <span className="sr-only" role="status">
        Loading your portal
      </span>
      <div className="border-b bg-background">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Skeleton className="size-9 rounded-lg" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="ml-auto size-8 rounded-full" />
        </div>
      </div>
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <Skeleton className="h-8 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-subtle p-4">
      <Card className="w-full max-w-md">
        <CardContent className="pt-6">{children}</CardContent>
      </Card>
    </div>
  );
}

/** Team members opening /portal: the portal is the client view; team accounts don't have one. */
function StaffNotice() {
  usePortalTitle('Client portal');
  const { can } = useAuth();
  return (
    <Centered>
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
          <Eye className="size-6" />
        </span>
        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold">This is the client view</h1>
          <p className="text-sm text-muted-foreground">
            The client portal is where your customers sign in to follow their projects, pay invoices, approve quotes and raise requests. Team accounts don’t
            have a client portal of their own.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link to="/dashboard">Back to dashboard</Link>
          </Button>
          {can('portal.manage') && (
            <Button asChild variant="outline">
              <Link to="/settings/client-portal">Client portal settings</Link>
            </Button>
          )}
        </div>
      </div>
    </Centered>
  );
}

/** Client account without a linked client (e.g. access revoked, or invited without choosing a client). */
function NoAccess() {
  usePortalTitle('Client portal');
  const { logout, session } = useAuth();
  const navigate = useNavigate();
  return (
    <Centered>
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex size-12 items-center justify-center rounded-xl bg-warning/12 text-warning">
          <ShieldAlert className="size-6" />
        </span>
        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold">Your portal isn’t set up yet</h1>
          <p className="text-sm text-muted-foreground">
            {session?.tenant?.name ? `Your account with ${session.tenant.name} isn’t linked to a client yet.` : 'Your account isn’t linked to a client yet.'} Ask
            your contact to send you a new invitation.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={async () => {
            await logout();
            navigate('/login', { replace: true });
          }}
        >
          <LogOut /> Sign out
        </Button>
      </div>
    </Centered>
  );
}
