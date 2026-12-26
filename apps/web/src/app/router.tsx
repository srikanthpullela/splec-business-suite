import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router';
import type { PermissionKey } from '@splec/shared';
import { useAuth } from '@/lib/auth';
import RouteErrorPage from '@/features/misc/RouteErrorPage';
import NotFoundPage from '@/features/misc/NotFoundPage';
import { FullScreenLoader, RequireAuth, RequireGuest, RequirePermission, RequirePlatformAdmin } from './guards';
import { AppLayout } from './layout/AppLayout';
import { ALL_NAV_ITEMS, canSeeItem, permissionsFor } from './navigation';

type Page = LazyExoticComponent<ComponentType>;

// Auth & onboarding
const LoginPage = lazy(() => import('@/features/auth/LoginPage'));
const RegisterPage = lazy(() => import('@/features/auth/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('@/features/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/features/auth/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('@/features/auth/VerifyEmailPage'));
const AcceptInvitationPage = lazy(() => import('@/features/auth/AcceptInvitationPage'));
const NoCompanyPage = lazy(() => import('@/features/auth/NoCompanyPage'));
const AccountPage = lazy(() => import('@/features/account/AccountPage'));

// Modules
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const BusinessesPage = lazy(() => import('@/features/dashboard/BusinessesPage'));
const IdeasPage = lazy(() => import('@/features/ideas/IdeasPage'));
const IdeaDetailPage = lazy(() => import('@/features/ideas/IdeaDetailPage'));
const IdeaEditorPage = lazy(() => import('@/features/ideas/IdeaEditorPage'));
const CrmOverviewPage = lazy(() => import('@/features/crm/CrmOverviewPage'));
const LeadsPage = lazy(() => import('@/features/crm/LeadsPage'));
const LeadDetailPage = lazy(() => import('@/features/crm/LeadDetailPage'));
const ClientsPage = lazy(() => import('@/features/crm/ClientsPage'));
const ClientDetailPage = lazy(() => import('@/features/crm/ClientDetailPage'));
const ProjectsPage = lazy(() => import('@/features/projects/ProjectsPage'));
const ProjectDetailPage = lazy(() => import('@/features/projects/ProjectDetailPage'));
const MilestonesPage = lazy(() => import('@/features/projects/MilestonesPage'));
const TasksPage = lazy(() => import('@/features/tasks/TasksPage'));
const TicketsPage = lazy(() => import('@/features/tasks/TicketsPage'));
const BacklogPage = lazy(() => import('@/features/tasks/BacklogPage'));
const EmployeesPage = lazy(() => import('@/features/people/EmployeesPage'));
const EmployeeDetailPage = lazy(() => import('@/features/people/EmployeeDetailPage'));
const DepartmentsPage = lazy(() => import('@/features/people/DepartmentsPage'));
const InvoicesPage = lazy(() => import('@/features/finance/InvoicesPage'));
const InvoiceEditorPage = lazy(() => import('@/features/finance/InvoiceEditorPage'));
const InvoiceDetailPage = lazy(() => import('@/features/finance/InvoiceDetailPage'));
const PaymentsPage = lazy(() => import('@/features/finance/PaymentsPage'));
const ExpensesPage = lazy(() => import('@/features/finance/ExpensesPage'));
const AssetsPage = lazy(() => import('@/features/assets/AssetsPage'));
const DocumentsPage = lazy(() => import('@/features/documents/DocumentsPage'));
const FinancialReportsPage = lazy(() => import('@/features/finance/FinancialReportsPage'));
const MarketplacePage = lazy(() => import('@/features/integrations/MarketplacePage'));
const ConnectedAppsPage = lazy(() => import('@/features/integrations/ConnectedAppsPage'));
const WebhooksPage = lazy(() => import('@/features/integrations/WebhooksPage'));
const NotificationsPage = lazy(() => import('@/features/notifications/NotificationsPage'));
const CompanySettingsPage = lazy(() => import('@/features/admin/CompanySettingsPage'));
const RolesPage = lazy(() => import('@/features/admin/RolesPage'));
const SubscriptionPage = lazy(() => import('@/features/admin/SubscriptionPage'));
const AuditLogsPage = lazy(() => import('@/features/admin/AuditLogsPage'));
const PlatformOverviewPage = lazy(() => import('@/features/platform/PlatformOverviewPage'));
const PlatformTenantsPage = lazy(() => import('@/features/platform/PlatformTenantsPage'));
const PlatformPlansPage = lazy(() => import('@/features/platform/PlatformPlansPage'));
const ComingSoonPage = lazy(() => import('@/features/misc/ComingSoonPage'));
// Phase 3–5
const QuotationsPage = lazy(() => import('@/features/quotes/QuotationsPage'));
const QuotationEditorPage = lazy(() => import('@/features/quotes/QuotationEditorPage'));
const QuotationDetailPage = lazy(() => import('@/features/quotes/QuotationDetailPage'));
const PublicQuotePage = lazy(() => import('@/features/quotes/PublicQuotePage'));
const PublicPayPage = lazy(() => import('@/features/pay/PublicPayPage'));
const SprintsPage = lazy(() => import('@/features/agile/SprintsPage'));
const SprintDetailPage = lazy(() => import('@/features/agile/SprintDetailPage'));
const ReleasesPage = lazy(() => import('@/features/agile/ReleasesPage'));
const ReleaseDetailPage = lazy(() => import('@/features/agile/ReleaseDetailPage'));
const TimeTrackingPage = lazy(() => import('@/features/time/TimeTrackingPage'));
const GithubIntegrationPage = lazy(() => import('@/features/integrations/github/GithubIntegrationPage'));
const WhereIntegrationPage = lazy(() => import('@/features/integrations/where/WhereIntegrationPage'));
const JiraIntegrationPage = lazy(() => import('@/features/integrations/jira/JiraIntegrationPage'));
const RazorpayIntegrationPage = lazy(() => import('@/features/integrations/razorpay/RazorpayIntegrationPage'));
const PortalApp = lazy(() => import('@/features/portal/PortalApp'));
const PortalSettingsPage = lazy(() => import('@/features/portal/PortalSettingsPage'));

/** Public page with its own full-screen loading fallback. */
function standalone(Page: Page) {
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <Page />
    </Suspense>
  );
}

function guest(Page: Page) {
  return <RequireGuest>{standalone(Page)}</RequireGuest>;
}

/** In-app page guarded by the permissions configured in navigation.ts for `navPath`. */
function page(Page: Page, perms?: PermissionKey[]) {
  return (
    <RequirePermission perms={perms}>
      <Page />
    </RequirePermission>
  );
}

const nav = (path: string) => permissionsFor(path);

function platform(Page: Page) {
  return (
    <RequirePlatformAdmin>
      <Page />
    </RequirePlatformAdmin>
  );
}

/** `/` → first page the user can open (normally the dashboard). */
function IndexRedirect() {
  const { session } = useAuth();
  const access = { permissions: session?.permissions ?? [], isPlatformAdmin: !!session?.user.isPlatformAdmin };
  // Client (portal-only) users land in the client portal.
  if (access.permissions.includes('portal.access') && !access.permissions.includes('dashboard.view')) {
    return <Navigate to="/portal" replace />;
  }
  const first = ALL_NAV_ITEMS.find((i) => i.status === 'live' && !i.platformOnly && canSeeItem(i, access));
  return <Navigate to={first?.path ?? '/account'} replace />;
}

export const appRoutes: RouteObject[] = [
  { path: '/login', element: guest(LoginPage) },
  { path: '/register', element: guest(RegisterPage) },
  { path: '/forgot-password', element: guest(ForgotPasswordPage) },
  { path: '/reset-password', element: standalone(ResetPasswordPage) },
  { path: '/verify-email', element: standalone(VerifyEmailPage) },
  { path: '/invite/:token', element: standalone(AcceptInvitationPage) },
  // Public share links (no account needed): invoice payment and quotation approval.
  { path: '/pay/:token', element: standalone(PublicPayPage) },
  { path: '/q/:token', element: standalone(PublicQuotePage) },
  // Client portal: its own layout and nested routes (see features/portal/PortalApp.tsx).
  {
    // PortalApp checks portal.access itself (staff see a "this is the client view" notice).
    path: '/portal/*',
    element: <RequireAuth>{standalone(PortalApp)}</RequireAuth>,
  },
  {
    path: '/no-company',
    element: <RequireAuth requireCompany={false}>{standalone(NoCompanyPage)}</RequireAuth>,
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    errorElement: <RouteErrorPage />,
    children: [
      {
        errorElement: <RouteErrorPage />,
        children: [
          { index: true, element: <IndexRedirect /> },
          { path: 'dashboard', element: page(DashboardPage, nav('/dashboard')) },
          { path: 'businesses', element: page(BusinessesPage) },
          { path: 'ideas', element: page(IdeasPage, nav('/ideas')) },
          { path: 'ideas/new', element: page(IdeaEditorPage, ['ideas.contribute']) },
          { path: 'ideas/:id', element: page(IdeaDetailPage, nav('/ideas')) },
          { path: 'ideas/:id/edit', element: page(IdeaEditorPage, ['ideas.contribute']) },

          { path: 'crm', element: page(CrmOverviewPage, nav('/crm')) },
          { path: 'crm/leads', element: page(LeadsPage, nav('/crm/leads')) },
          { path: 'crm/leads/:id', element: page(LeadDetailPage, nav('/crm/leads')) },
          { path: 'crm/clients', element: page(ClientsPage, nav('/crm/clients')) },
          { path: 'crm/clients/:id', element: page(ClientDetailPage, nav('/crm/clients')) },

          { path: 'projects', element: page(ProjectsPage, nav('/projects')) },
          { path: 'projects/:id', element: page(ProjectDetailPage, nav('/projects')) },
          { path: 'milestones', element: page(MilestonesPage, nav('/milestones')) },
          { path: 'tasks', element: page(TasksPage, nav('/tasks')) },
          { path: 'tickets', element: page(TicketsPage, nav('/tickets')) },
          { path: 'backlog', element: page(BacklogPage, nav('/backlog')) },

          { path: 'people/employees', element: page(EmployeesPage, nav('/people/employees')) },
          { path: 'people/employees/:membershipId', element: page(EmployeeDetailPage, nav('/people/employees')) },
          { path: 'people/departments', element: page(DepartmentsPage, nav('/people/departments')) },

          { path: 'finance/invoices', element: page(InvoicesPage, nav('/finance/invoices')) },
          { path: 'finance/invoices/new', element: page(InvoiceEditorPage, ['invoices.create']) },
          { path: 'finance/invoices/:id', element: page(InvoiceDetailPage, nav('/finance/invoices')) },
          { path: 'finance/invoices/:id/edit', element: page(InvoiceEditorPage, ['invoices.update']) },
          { path: 'finance/payments', element: page(PaymentsPage, nav('/finance/payments')) },
          { path: 'finance/expenses', element: page(ExpensesPage, nav('/finance/expenses')) },
          { path: 'assets', element: page(AssetsPage, nav('/assets')) },
          { path: 'documents', element: page(DocumentsPage, nav('/documents')) },
          { path: 'finance/reports', element: page(FinancialReportsPage, nav('/finance/reports')) },
          { path: 'finance/quotations', element: page(QuotationsPage, nav('/finance/quotations')) },
          { path: 'finance/quotations/new', element: page(QuotationEditorPage, ['quotations.create']) },
          { path: 'finance/quotations/:id', element: page(QuotationDetailPage, nav('/finance/quotations')) },
          { path: 'finance/quotations/:id/edit', element: page(QuotationEditorPage, ['quotations.update']) },
          { path: 'crm/proposals', element: page(QuotationsPage, nav('/crm/proposals')) },

          { path: 'sprints', element: page(SprintsPage, nav('/sprints')) },
          { path: 'sprints/:id', element: page(SprintDetailPage, nav('/sprints')) },
          { path: 'releases', element: page(ReleasesPage, nav('/releases')) },
          { path: 'releases/:id', element: page(ReleaseDetailPage, nav('/releases')) },
          { path: 'time', element: page(TimeTrackingPage, nav('/time')) },

          { path: 'integrations', element: page(MarketplacePage, nav('/integrations')) },
          { path: 'integrations/connected', element: page(ConnectedAppsPage, nav('/integrations/connected')) },
          { path: 'integrations/webhooks', element: page(WebhooksPage, nav('/integrations/webhooks')) },
          { path: 'integrations/github', element: page(GithubIntegrationPage, ['integrations.view']) },
          { path: 'integrations/where', element: page(WhereIntegrationPage, ['integrations.view']) },
          { path: 'integrations/jira', element: page(JiraIntegrationPage, ['integrations.view']) },
          { path: 'integrations/razorpay', element: page(RazorpayIntegrationPage, ['integrations.view']) },
          { path: 'settings/client-portal', element: page(PortalSettingsPage, ['portal.manage']) },

          { path: 'notifications', element: page(NotificationsPage) },
          { path: 'account', element: page(AccountPage) },

          { path: 'settings/company', element: page(CompanySettingsPage, nav('/settings/company')) },
          { path: 'settings/roles', element: page(RolesPage, nav('/settings/roles')) },
          { path: 'settings/subscription', element: page(SubscriptionPage, nav('/settings/subscription')) },
          { path: 'settings/audit-logs', element: page(AuditLogsPage, nav('/settings/audit-logs')) },

          { path: 'platform', element: platform(PlatformOverviewPage) },
          { path: 'platform/tenants', element: platform(PlatformTenantsPage) },
          { path: 'platform/plans', element: platform(PlatformPlansPage) },

          { path: 'soon/:module', element: page(ComingSoonPage) },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(appRoutes);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
