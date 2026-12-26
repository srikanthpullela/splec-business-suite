import type { ComponentType } from 'react';
import {
  Activity,
  ChartColumn,
  Blocks,
  Bot,
  Briefcase,
  Building,
  CalendarCheck,
  CalendarDays,
  ChartLine,
  ChartPie,
  Clock,
  Code,
  CreditCard,
  Crown,
  FileCheck,
  FilePen,
  FileText,
  Flag,
  FolderKanban,
  FolderOpen,
  Handshake,
  Layers,
  LayoutDashboard,
  Lightbulb,
  ListTodo,
  MonitorSmartphone,
  Network,
  Package,
  Plug,
  Receipt,
  Repeat,
  Rocket,
  ScrollText,
  Globe,
  Server,
  Settings,
  ShieldCheck,
  SquareCheckBig,
  Target,
  Timer,
  Bug,
  Users,
  Wallet,
  Webhook,
} from 'lucide-react';
import { hasAnyPermission, type PermissionKey } from '@splec/shared';

export type NavIcon = ComponentType<{ className?: string }>;

export interface NavItem {
  /** Stable id; for "soon" items also the `/soon/:module` slug. */
  id: string;
  label: string;
  path: string;
  icon: NavIcon;
  /** Any-of. Omitted = visible to every member of the company. */
  permissions?: PermissionKey[];
  status: 'live' | 'soon';
  phase?: number;
  description: string;
  /** Extra words that help command-palette search. */
  keywords?: string[];
  /** Only shown to platform super admins. */
  platformOnly?: boolean;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
  platformOnly?: boolean;
}

const soon = (
  id: string,
  label: string,
  icon: NavIcon,
  phase: number,
  description: string,
  permissions?: PermissionKey[],
): NavItem => ({ id, label, path: `/soon/${id}`, icon, status: 'soon', phase, description, permissions });

const PROJECT_VIEW: PermissionKey[] = ['projects.view_all', 'projects.view_assigned'];
const TASK_VIEW: PermissionKey[] = ['tasks.view_all', 'tasks.view_assigned'];

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      {
        id: 'dashboard',
        label: 'Dashboard',
        path: '/dashboard',
        icon: LayoutDashboard,
        permissions: ['dashboard.view'],
        status: 'live',
        description: 'Company-wide KPIs, activity and what needs your attention.',
        keywords: ['home', 'overview', 'kpi'],
      },
      {
        id: 'my-businesses',
        label: 'My businesses',
        path: '/businesses',
        icon: Building,
        status: 'live',
        description: 'Open the businesses you belong to.',
        keywords: ['companies', 'switch', 'dashboard'],
      },
      {
        id: 'ideas',
        label: 'Ideas',
        path: '/ideas',
        icon: Lightbulb,
        permissions: ['ideas.view'],
        status: 'live',
        description: 'Directors share ideas, ask questions on any passage and discuss them.',
        keywords: ['discussion', 'brainstorm', 'notes', 'directors', 'board', 'comments'],
      },
    ],
  },
  {
    id: 'business',
    label: 'Business',
    items: [
      {
        id: 'crm',
        label: 'CRM',
        path: '/crm',
        icon: Handshake,
        permissions: ['leads.view', 'clients.view'],
        status: 'live',
        description: 'Pipeline overview, follow-ups and client health.',
        keywords: ['sales', 'pipeline'],
      },
      {
        id: 'leads',
        label: 'Leads',
        path: '/crm/leads',
        icon: Target,
        permissions: ['leads.view'],
        status: 'live',
        description: 'Track prospects through your sales pipeline.',
        keywords: ['prospects', 'deals', 'pipeline'],
      },
      {
        id: 'clients',
        label: 'Clients',
        path: '/crm/clients',
        icon: Building,
        permissions: ['clients.view'],
        status: 'live',
        description: 'Customer accounts, contacts and billing details.',
        keywords: ['customers', 'accounts', 'companies'],
      },
      {
        id: 'proposals',
        label: 'Proposals',
        path: '/crm/proposals',
        icon: FilePen,
        permissions: ['quotations.view'],
        status: 'live',
        description: 'Send proposals and quotations to prospects and track approvals.',
        keywords: ['quote', 'estimate', 'proposal'],
      },
      {
        id: 'projects',
        label: 'Projects',
        path: '/projects',
        icon: FolderKanban,
        permissions: PROJECT_VIEW,
        status: 'live',
        description: 'Plan, staff and deliver client and internal projects.',
        keywords: ['delivery', 'engagements'],
      },
    ],
  },
  {
    id: 'delivery',
    label: 'Project Delivery',
    items: [
      {
        id: 'tasks',
        label: 'Tasks',
        path: '/tasks',
        icon: SquareCheckBig,
        permissions: TASK_VIEW,
        status: 'live',
        description: 'Boards and lists of work across all projects.',
        keywords: ['issues', 'board', 'kanban', 'todo'],
      },
      {
        id: 'tickets',
        label: 'Tickets',
        path: '/tickets',
        icon: Bug,
        permissions: TASK_VIEW,
        status: 'live',
        description: 'Bugs and support requests.',
        keywords: ['bugs', 'support', 'issues'],
      },
      {
        id: 'backlog',
        label: 'Backlogs',
        path: '/backlog',
        icon: ListTodo,
        permissions: TASK_VIEW,
        status: 'live',
        description: 'Groom and prioritise upcoming work.',
        keywords: ['grooming', 'stories'],
      },
      {
        id: 'sprints',
        label: 'Sprints',
        path: '/sprints',
        icon: Timer,
        permissions: TASK_VIEW,
        status: 'live',
        description: 'Plan time-boxed iterations with burndown and velocity tracking.',
        keywords: ['scrum', 'agile', 'iteration', 'burndown', 'velocity'],
      },
      {
        id: 'milestones',
        label: 'Milestones',
        path: '/milestones',
        icon: Flag,
        permissions: PROJECT_VIEW,
        status: 'live',
        description: 'Key delivery dates across projects.',
        keywords: ['deadlines', 'deliverables'],
      },
      {
        id: 'releases',
        label: 'Releases',
        path: '/releases',
        icon: Rocket,
        permissions: TASK_VIEW,
        status: 'live',
        description: 'Version and ship releases with changelogs.',
        keywords: ['version', 'changelog', 'deploy'],
      },
    ],
  },
  {
    id: 'people',
    label: 'People',
    items: [
      {
        id: 'employees',
        label: 'Employees',
        path: '/people/employees',
        icon: Users,
        permissions: ['employees.view'],
        status: 'live',
        description: 'Team directory, roles and invitations.',
        keywords: ['team', 'staff', 'members', 'invite'],
      },
      {
        id: 'departments',
        label: 'Departments',
        path: '/people/departments',
        icon: Network,
        permissions: ['employees.view'],
        status: 'live',
        description: 'Organise teams into departments.',
        keywords: ['teams', 'org chart'],
      },
      soon('attendance', 'Attendance', CalendarCheck, 4, 'Daily check-ins and attendance records.', ['employees.view']),
      soon('leave', 'Leave', CalendarDays, 4, 'Leave requests, balances and approvals.', ['employees.view']),
      {
        id: 'time-tracking',
        label: 'Time Tracking',
        path: '/time',
        icon: Clock,
        permissions: ['time.track', 'time.view_all', 'time.approve'],
        status: 'live',
        description: 'Timers, timesheets, approvals and billable hours.',
        keywords: ['timer', 'timesheet', 'hours', 'billable'],
      },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    items: [
      {
        id: 'quotations',
        label: 'Quotations',
        path: '/finance/quotations',
        icon: FileCheck,
        permissions: ['quotations.view'],
        status: 'live',
        description: 'GST-ready quotations with versions, client approval and conversion to invoices.',
        keywords: ['quote', 'estimate', 'proposal'],
      },
      {
        id: 'invoices',
        label: 'Invoices',
        path: '/finance/invoices',
        icon: FileText,
        permissions: ['invoices.view'],
        status: 'live',
        description: 'GST invoices, credit and receivables.',
        keywords: ['billing', 'gst', 'receivables'],
      },
      {
        id: 'payments',
        label: 'Payments',
        path: '/finance/payments',
        icon: CreditCard,
        permissions: ['payments.view'],
        status: 'live',
        description: 'Payments received against invoices.',
        keywords: ['receipts', 'collections', 'upi'],
      },
      {
        id: 'expenses',
        label: 'Expenses',
        path: '/finance/expenses',
        icon: Receipt,
        permissions: ['expenses.view'],
        status: 'live',
        description: 'Company spend, approvals and categories.',
        keywords: ['spend', 'costs', 'bills'],
      },
      {
        id: 'financial-reports',
        label: 'Financial Reports',
        path: '/finance/reports',
        icon: ChartPie,
        permissions: ['finance.reports'],
        status: 'live',
        description: 'Revenue, receivables, GST and expense summaries.',
        keywords: ['p&l', 'revenue', 'gst report'],
      },
    ],
  },
  {
    id: 'resources',
    label: 'Resources',
    items: [
      {
        id: 'documents',
        label: 'Documents',
        path: '/documents',
        icon: FolderOpen,
        permissions: ['documents.view'],
        status: 'live',
        description: 'Contracts, policies, templates and other company files, in folders.',
        keywords: ['files', 'contracts', 'policies', 'folders', 'drive'],
      },
      {
        id: 'assets',
        label: 'Assets',
        path: '/assets',
        icon: MonitorSmartphone,
        permissions: ['assets.view'],
        status: 'live',
        description: 'Laptops, phones, licences and other equipment, and who has them.',
        keywords: ['equipment', 'laptops', 'inventory', 'devices', 'hardware'],
      },
      soon(
        'subscriptions',
        'Subscriptions',
        Repeat,
        3,
        'Track the software subscriptions your company pays for (separate from your Elqyra plan).',
        ['expenses.view'],
      ),
    ],
  },
  {
    id: 'integrations',
    label: 'Integrations',
    items: [
      {
        id: 'marketplace',
        label: 'Integration Marketplace',
        path: '/integrations',
        icon: Blocks,
        permissions: ['integrations.view'],
        status: 'live',
        description: 'Browse and connect apps like Jira, GitHub, Slack and Razorpay.',
        keywords: ['apps', 'connectors', 'marketplace'],
      },
      {
        id: 'connected-apps',
        label: 'Connected Applications',
        path: '/integrations/connected',
        icon: Plug,
        permissions: ['integrations.view'],
        status: 'live',
        description: 'Manage your active connections and sync status.',
        keywords: ['connections', 'sync'],
      },
      soon('api', 'API Management', Code, 6, 'API keys and usage for building on Elqyra.', ['integrations.manage']),
      {
        id: 'webhooks',
        label: 'Webhooks',
        path: '/integrations/webhooks',
        icon: Webhook,
        permissions: ['webhooks.manage'],
        status: 'live',
        description: 'Send real-time events to your own endpoints.',
        keywords: ['events', 'callbacks'],
      },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    items: [
      soon('analytics', 'Analytics', ChartLine, 7, 'Cross-module analytics and trends.', ['reports.view']),
      soon('reports', 'Reports', ChartColumn, 7, 'Build, schedule and export custom reports.', ['reports.view']),
      soon('ai-assistant', 'AI Assistant', Bot, 7, 'Ask questions about your business in plain language.', ['ai.use']),
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    items: [
      {
        id: 'company-settings',
        label: 'Company Settings',
        path: '/settings/company',
        icon: Settings,
        permissions: ['company.view'],
        status: 'live',
        description: 'Company profile, GST details, branding and defaults.',
        keywords: ['profile', 'gstin', 'branding', 'organisation'],
      },
      {
        id: 'roles',
        label: 'Roles and Permissions',
        path: '/settings/roles',
        icon: ShieldCheck,
        permissions: ['roles.view'],
        status: 'live',
        description: 'Control what each role can see and do.',
        keywords: ['rbac', 'access', 'security'],
      },
      {
        id: 'subscription',
        label: 'Subscription',
        path: '/settings/subscription',
        icon: Wallet,
        permissions: ['subscription.view'],
        status: 'live',
        description: 'Your Elqyra plan, usage and billing.',
        keywords: ['plan', 'billing', 'upgrade', 'trial'],
      },
      {
        id: 'audit-logs',
        label: 'Audit Logs',
        path: '/settings/audit-logs',
        icon: ScrollText,
        permissions: ['audit.view'],
        status: 'live',
        description: 'Who did what, and when.',
        keywords: ['history', 'activity', 'security'],
      },
      {
        id: 'client-portal',
        label: 'Client Portal',
        path: '/settings/client-portal',
        icon: Globe,
        permissions: ['portal.manage'],
        status: 'live',
        description: 'Invite clients and control what they can see in their portal.',
        keywords: ['customer', 'portal', 'client access'],
      },
    ],
  },
  {
    id: 'platform',
    label: 'Platform',
    platformOnly: true,
    items: [
      {
        id: 'platform-overview',
        label: 'Platform Overview',
        path: '/platform',
        icon: Activity,
        status: 'live',
        platformOnly: true,
        description: 'Platform-wide health and growth.',
      },
      {
        id: 'platform-tenants',
        label: 'Businesses',
        path: '/platform/tenants',
        icon: Server,
        status: 'live',
        platformOnly: true,
        description: 'All companies on Elqyra.',
        keywords: ['companies', 'customers'],
      },
      {
        id: 'platform-plans',
        label: 'Plans',
        path: '/platform/plans',
        icon: Crown,
        status: 'live',
        platformOnly: true,
        description: 'SaaS plans, pricing and limits.',
      },
    ],
  },
];

/** Extra icons other modules may reuse for consistency. */
export const MODULE_ICONS = { Briefcase, Layers, Package } as const;

export const ALL_NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((s) => s.items);

export interface NavAccess {
  permissions: readonly string[];
  isPlatformAdmin: boolean;
}

export function canSeeItem(item: NavItem, access: NavAccess): boolean {
  if (item.platformOnly) return access.isPlatformAdmin;
  if (!item.permissions || item.permissions.length === 0) return true;
  return hasAnyPermission(access.permissions, ...item.permissions);
}

/** Sections with only the items the user may see; empty sections are dropped. */
export function filterNavigation(sections: NavSection[], access: NavAccess): NavSection[] {
  return sections
    .filter((s) => !s.platformOnly || access.isPlatformAdmin)
    .map((s) => ({ ...s, items: s.items.filter((i) => canSeeItem(i, access)) }))
    .filter((s) => s.items.length > 0);
}

export function findNavItemById(id: string): NavItem | undefined {
  return ALL_NAV_ITEMS.find((i) => i.id === id);
}

/** Best (longest-prefix) nav item for a pathname, plus its section. */
export function matchNav(pathname: string): { item: NavItem; section: NavSection } | undefined {
  if (pathname.startsWith('/soon/')) {
    const id = pathname.split('/')[2] ?? '';
    for (const section of NAV_SECTIONS) {
      const item = section.items.find((i) => i.id === id);
      if (item) return { item, section };
    }
    return undefined;
  }
  let best: { item: NavItem; section: NavSection } | undefined;
  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      if (item.status !== 'live') continue;
      const match = pathname === item.path || pathname.startsWith(item.path === '/' ? '/' : `${item.path}/`);
      if (match && (!best || item.path.length > best.item.path.length)) best = { item, section };
    }
  }
  return best;
}

/** Permissions guarding a route path (from navigation config). */
export function permissionsFor(path: string): PermissionKey[] | undefined {
  return ALL_NAV_ITEMS.find((i) => i.path === path)?.permissions;
}
