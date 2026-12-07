import { ALL_PERMISSIONS, type PermissionKey } from './permissions';

export const SYSTEM_ROLE_KEYS = [
  'owner',
  'admin',
  'project_manager',
  'team_lead',
  'employee',
  'finance_manager',
  'sales_manager',
  'client',
] as const;
export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

export interface RoleTemplate {
  key: SystemRoleKey;
  name: string;
  description: string;
  permissions: PermissionKey[];
}

const BASE: PermissionKey[] = ['dashboard.view', 'company.view'];

/**
 * Default roles seeded for every new company. Owners always receive every permission
 * (including ones added in future releases); other system roles can be edited by the company.
 */
export const SYSTEM_ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: 'owner',
    name: 'Company Owner',
    description: 'Full access to everything in the company, including billing and ownership.',
    permissions: ALL_PERMISSIONS.filter((p) => p !== 'portal.access'),
  },
  {
    key: 'admin',
    name: 'Company Admin',
    description: 'Manages the company, people, and all modules. Cannot change the subscription.',
    permissions: ALL_PERMISSIONS.filter((p) => p !== 'subscription.manage' && p !== 'portal.access'),
  },
  {
    key: 'project_manager',
    name: 'Project Manager',
    description: 'Creates and manages assigned projects, milestones and tasks.',
    permissions: [
      ...BASE,
      'employees.view',
      'clients.view',
      'leads.view',
      'projects.view_assigned',
      'projects.create',
      'projects.update',
      'milestones.manage',
      'tasks.view_all',
      'tasks.create',
      'tasks.update',
      'tasks.delete',
      'tasks.comment',
      'sprints.manage',
      'releases.manage',
      'time.track',
      'time.view_all',
      'time.approve',
      'quotations.view',
      'portal.manage',
      'reports.view',
      'ai.use',
    ],
  },
  {
    key: 'team_lead',
    name: 'Team Lead',
    description: 'Coordinates a team on assigned projects and manages their tasks.',
    permissions: [
      ...BASE,
      'employees.view',
      'projects.view_assigned',
      'tasks.view_all',
      'tasks.create',
      'tasks.update',
      'tasks.comment',
      'sprints.manage',
      'releases.manage',
      'time.track',
      'time.approve',
      'reports.view',
    ],
  },
  {
    key: 'employee',
    name: 'Employee',
    description: 'Works on assigned projects and tasks.',
    permissions: [
      ...BASE,
      'employees.view',
      'projects.view_assigned',
      'tasks.view_assigned',
      'tasks.create',
      'tasks.update',
      'tasks.comment',
      'time.track',
    ],
  },
  {
    key: 'finance_manager',
    name: 'Finance Manager',
    description: 'Manages invoices, payments, expenses and financial reports.',
    permissions: [
      ...BASE,
      'clients.view',
      'projects.view_all',
      'invoices.view',
      'invoices.create',
      'invoices.update',
      'invoices.delete',
      'invoices.issue',
      'invoices.export',
      'payments.view',
      'payments.record',
      'payments.refund',
      'expenses.view',
      'expenses.create',
      'expenses.update',
      'expenses.delete',
      'expenses.approve',
      'finance.reports',
      'quotations.view',
      'quotations.create',
      'quotations.update',
      'quotations.delete',
      'quotations.send',
      'time.view_all',
      'reports.view',
      'reports.export',
      'subscription.view',
    ],
  },
  {
    key: 'sales_manager',
    name: 'Sales Manager',
    description: 'Owns the sales pipeline, leads and client relationships.',
    permissions: [
      ...BASE,
      'leads.view',
      'leads.create',
      'leads.update',
      'leads.delete',
      'leads.export',
      'clients.view',
      'clients.create',
      'clients.update',
      'clients.export',
      'projects.view_all',
      'invoices.view',
      'quotations.view',
      'quotations.create',
      'quotations.update',
      'quotations.delete',
      'quotations.send',
      'reports.view',
      'ai.use',
    ],
  },
  {
    key: 'client',
    name: 'Client',
    description: 'External customer with access to the client portal only.',
    permissions: ['portal.access'],
  },
];

export const ROLE_TEMPLATE_BY_KEY: Record<SystemRoleKey, RoleTemplate> = Object.fromEntries(
  SYSTEM_ROLE_TEMPLATES.map((r) => [r.key, r]),
) as Record<SystemRoleKey, RoleTemplate>;
