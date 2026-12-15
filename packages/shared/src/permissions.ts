/**
 * Permission catalog — the single source of truth for RBAC across API and web.
 * Keys follow `<resource>.<action>`. Roles store arrays of these keys.
 */
export interface PermissionDefinition {
  key: string;
  label: string;
  description?: string;
}

export interface PermissionGroup {
  module: string;
  label: string;
  permissions: readonly PermissionDefinition[];
}

export const PERMISSION_GROUPS = [
  {
    module: 'dashboard',
    label: 'Dashboard',
    permissions: [{ key: 'dashboard.view', label: 'View dashboard' }],
  },
  {
    module: 'ideas',
    label: 'Ideas',
    permissions: [
      { key: 'ideas.view', label: 'View ideas & discussions' },
      { key: 'ideas.contribute', label: 'Post ideas, comments & images' },
      { key: 'ideas.manage', label: 'Manage idea groups & moderate any idea or comment' },
    ],
  },
  {
    module: 'company',
    label: 'Company',
    permissions: [
      { key: 'company.view', label: 'View company profile' },
      { key: 'company.manage', label: 'Edit company profile & settings' },
      { key: 'departments.manage', label: 'Manage departments & branches' },
    ],
  },
  {
    module: 'employees',
    label: 'Employees',
    permissions: [
      { key: 'employees.view', label: 'View employee directory' },
      { key: 'employees.invite', label: 'Invite employees' },
      { key: 'employees.update', label: 'Edit employee profiles & roles' },
      { key: 'employees.deactivate', label: 'Deactivate / remove employees' },
      { key: 'employees.export', label: 'Export employee data' },
    ],
  },
  {
    module: 'roles',
    label: 'Roles & Permissions',
    permissions: [
      { key: 'roles.view', label: 'View roles' },
      { key: 'roles.manage', label: 'Create & edit custom roles' },
    ],
  },
  {
    module: 'crm',
    label: 'CRM',
    permissions: [
      { key: 'leads.view', label: 'View leads' },
      { key: 'leads.create', label: 'Create leads' },
      { key: 'leads.update', label: 'Edit leads & move pipeline stages' },
      { key: 'leads.delete', label: 'Delete leads' },
      { key: 'leads.export', label: 'Export leads' },
      { key: 'clients.view', label: 'View clients' },
      { key: 'clients.create', label: 'Create clients' },
      { key: 'clients.update', label: 'Edit clients' },
      { key: 'clients.delete', label: 'Delete clients' },
      { key: 'clients.export', label: 'Export clients' },
    ],
  },
  {
    module: 'projects',
    label: 'Projects',
    permissions: [
      { key: 'projects.view_all', label: 'View all projects' },
      { key: 'projects.view_assigned', label: 'View assigned projects' },
      { key: 'projects.create', label: 'Create projects' },
      { key: 'projects.update', label: 'Edit projects (all, or managed ones)' },
      { key: 'projects.delete', label: 'Delete projects' },
      { key: 'projects.export', label: 'Export projects' },
      { key: 'milestones.manage', label: 'Manage milestones' },
    ],
  },
  {
    module: 'tasks',
    label: 'Tasks & Tickets',
    permissions: [
      { key: 'tasks.view_all', label: 'View all tasks in visible projects' },
      { key: 'tasks.view_assigned', label: 'View tasks assigned to / reported by me' },
      { key: 'tasks.create', label: 'Create tasks, bugs & stories' },
      { key: 'tasks.update', label: 'Edit tasks & change status' },
      { key: 'tasks.delete', label: 'Delete tasks' },
      { key: 'tasks.comment', label: 'Comment on tasks' },
      { key: 'sprints.manage', label: 'Plan, start & complete sprints' },
      { key: 'releases.manage', label: 'Manage releases' },
    ],
  },
  {
    module: 'time',
    label: 'Time Tracking',
    permissions: [
      { key: 'time.track', label: 'Track own time & submit timesheets' },
      { key: 'time.view_all', label: 'View everyone’s time entries & reports' },
      { key: 'time.approve', label: 'Approve or reject timesheets' },
    ],
  },
  {
    module: 'sales',
    label: 'Quotations & Proposals',
    permissions: [
      { key: 'quotations.view', label: 'View quotations' },
      { key: 'quotations.create', label: 'Create quotations' },
      { key: 'quotations.update', label: 'Edit draft quotations' },
      { key: 'quotations.delete', label: 'Delete draft quotations' },
      { key: 'quotations.send', label: 'Send, share & convert quotations' },
    ],
  },
  {
    module: 'finance',
    label: 'Finance',
    permissions: [
      { key: 'invoices.view', label: 'View invoices' },
      { key: 'invoices.create', label: 'Create draft invoices' },
      { key: 'invoices.update', label: 'Edit draft invoices' },
      { key: 'invoices.delete', label: 'Delete draft invoices' },
      { key: 'invoices.issue', label: 'Issue & cancel invoices' },
      { key: 'invoices.export', label: 'Export invoices' },
      { key: 'payments.view', label: 'View payments' },
      { key: 'payments.record', label: 'Record payments' },
      { key: 'payments.refund', label: 'Record refunds' },
      { key: 'expenses.view', label: 'View expenses' },
      { key: 'expenses.create', label: 'Create expenses' },
      { key: 'expenses.update', label: 'Edit expenses' },
      { key: 'expenses.delete', label: 'Delete expenses' },
      { key: 'expenses.approve', label: 'Approve expenses' },
      { key: 'finance.reports', label: 'View financial reports & KPIs' },
    ],
  },
  {
    module: 'documents',
    label: 'Documents',
    permissions: [
      { key: 'documents.view', label: 'View & download company documents' },
      { key: 'documents.manage', label: 'Upload, organise & delete documents and folders' },
    ],
  },
  {
    module: 'assets',
    label: 'Assets',
    permissions: [
      { key: 'assets.view', label: 'View company assets & who has them' },
      { key: 'assets.manage', label: 'Add, edit, assign & retire assets' },
    ],
  },
  {
    module: 'reports',
    label: 'Reports & Analytics',
    permissions: [
      { key: 'reports.view', label: 'View reports' },
      { key: 'reports.export', label: 'Export reports' },
    ],
  },
  {
    module: 'integrations',
    label: 'Integrations',
    permissions: [
      { key: 'integrations.view', label: 'View integrations' },
      { key: 'integrations.manage', label: 'Connect & configure integrations' },
      { key: 'webhooks.manage', label: 'Manage outgoing webhooks' },
    ],
  },
  {
    module: 'administration',
    label: 'Administration',
    permissions: [
      { key: 'audit.view', label: 'View audit logs' },
      { key: 'subscription.view', label: 'View subscription & usage' },
      { key: 'subscription.manage', label: 'Change plan & billing' },
    ],
  },
  {
    module: 'ai',
    label: 'AI Assistant',
    permissions: [{ key: 'ai.use', label: 'Use the AI business assistant' }],
  },
  {
    module: 'portal',
    label: 'Client Portal',
    permissions: [
      { key: 'portal.access', label: 'Access the client portal' },
      { key: 'portal.manage', label: 'Invite clients to the portal & manage what they see' },
    ],
  },
] as const satisfies readonly PermissionGroup[];

type GroupPermissions = (typeof PERMISSION_GROUPS)[number]['permissions'][number];
export type PermissionKey = GroupPermissions['key'];

export const ALL_PERMISSIONS: PermissionKey[] = PERMISSION_GROUPS.flatMap((g) =>
  g.permissions.map((p) => p.key as PermissionKey),
);

const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);
export function isPermissionKey(value: string): value is PermissionKey {
  return PERMISSION_SET.has(value);
}

/** True when the permission list contains at least one of the given keys. */
export function hasAnyPermission(granted: readonly string[], ...required: PermissionKey[]): boolean {
  return required.some((p) => granted.includes(p));
}
