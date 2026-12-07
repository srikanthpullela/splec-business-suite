import { Prisma } from '@prisma/client';
import type { AuthContext } from '../../core/context/request-context';

/** What the current member may see on aggregate screens (dashboard, search). */
export interface InsightsScope {
  tenantId: string;
  membershipId: string;
  projects: 'all' | 'assigned' | null;
  tasks: 'all' | 'assigned' | null;
  /** When tasks = 'all' but projects aren't all visible, tasks are limited to assigned projects. */
  taskProjectsAll: boolean;
  has: (p: string) => boolean;
}

export function scopeFor(auth: AuthContext): InsightsScope {
  const has = (p: string) => auth.permissions.has(p);
  const projects = has('projects.view_all') ? 'all' : has('projects.view_assigned') ? 'assigned' : null;
  const tasks = has('tasks.view_all') ? 'all' : has('tasks.view_assigned') ? 'assigned' : null;
  return {
    tenantId: auth.tenantId!,
    membershipId: auth.membershipId!,
    projects,
    tasks,
    taskProjectsAll: projects === 'all',
    has,
  };
}

const assignedProjectWhere = (membershipId: string): Prisma.ProjectWhereInput => ({
  OR: [{ managerId: membershipId }, { members: { some: { membershipId } } }],
});

/** Projects the member can see (caller must check `scope.projects` is not null). */
export function projectWhere(scope: InsightsScope, extra: Prisma.ProjectWhereInput = {}): Prisma.ProjectWhereInput {
  const base: Prisma.ProjectWhereInput = { tenantId: scope.tenantId, deletedAt: null };
  const vis = scope.projects === 'all' ? {} : assignedProjectWhere(scope.membershipId);
  return { AND: [base, vis, extra] };
}

/** Tasks the member can see (caller must check `scope.tasks` is not null). */
export function taskWhere(scope: InsightsScope, extra: Prisma.TaskWhereInput = {}): Prisma.TaskWhereInput {
  const base: Prisma.TaskWhereInput = { tenantId: scope.tenantId, deletedAt: null, project: { deletedAt: null } };
  let vis: Prisma.TaskWhereInput;
  if (scope.tasks === 'all') {
    vis = scope.taskProjectsAll ? {} : { project: assignedProjectWhere(scope.membershipId) };
  } else {
    vis = { OR: [{ assigneeId: scope.membershipId }, { reporterId: scope.membershipId }] };
  }
  return { AND: [base, vis, extra] };
}

/** Same visibility as `taskWhere`, as a SQL predicate over `tasks t JOIN projects p`. */
export function taskSqlVisibility(scope: InsightsScope): Prisma.Sql {
  const me = scope.membershipId;
  const base = Prisma.sql`t.tenant_id = ${scope.tenantId}::uuid AND t.deleted_at IS NULL AND p.deleted_at IS NULL`;
  if (scope.tasks === 'all') {
    if (scope.taskProjectsAll) return base;
    return Prisma.sql`${base} AND (p.manager_id = ${me}::uuid OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.membership_id = ${me}::uuid))`;
  }
  return Prisma.sql`${base} AND (t.assignee_id = ${me}::uuid OR t.reporter_id = ${me}::uuid)`;
}

/** Front-end route for an entity (used by activity feeds and search). */
export function entityUrl(entityType: string, entityId: string | null | undefined): string | null {
  if (!entityId) return null;
  switch (entityType) {
    case 'project':
      return `/projects/${entityId}`;
    case 'client':
      return `/crm/clients/${entityId}`;
    case 'lead':
      return `/crm/leads/${entityId}`;
    case 'task':
      return `/tasks?task=${entityId}`;
    case 'invoice':
      return `/finance/invoices/${entityId}`;
    case 'membership':
    case 'employee':
      return `/people/employees/${entityId}`;
    default:
      return null;
  }
}
