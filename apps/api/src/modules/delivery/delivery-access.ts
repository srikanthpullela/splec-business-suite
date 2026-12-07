import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PermissionKey } from '@splec/shared';
import type { AuthContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/db.service';
import { assertFound, forbidden } from '../../core/errors/app-errors';

const MANAGING_ROLES = new Set(['MANAGER', 'LEAD']);

export const badRef = (message: string, code = 'INVALID_REFERENCE') => new BadRequestException({ message, code });

/** Today's date (UTC midnight) — compared against @db.Date columns for "overdue". */
export function todayUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Visibility & management rules for the delivery module.
 * - projects.view_all → every project; otherwise projects the user manages or is a member of.
 * - tasks.view_all → every task in visible projects; otherwise tasks assigned to / reported by the user.
 */
@Injectable()
export class DeliveryAccess {
  projectWhere(auth: AuthContext): Prisma.ProjectWhereInput {
    const base: Prisma.ProjectWhereInput = { tenantId: auth.tenantId!, deletedAt: null };
    if (auth.permissions.has('projects.view_all')) return base;
    const m = auth.membershipId!;
    return { ...base, OR: [{ managerId: m }, { members: { some: { membershipId: m } } }] };
  }

  taskWhere(auth: AuthContext): Prisma.TaskWhereInput {
    const base: Prisma.TaskWhereInput = { tenantId: auth.tenantId!, deletedAt: null };
    if (auth.permissions.has('tasks.view_all')) return { ...base, project: this.projectWhere(auth) };
    const m = auth.membershipId!;
    return { ...base, project: { deletedAt: null }, OR: [{ assigneeId: m }, { reporterId: m }] };
  }

  /** Loads a project the current user can see (404 otherwise) with the user's own project membership. */
  async visibleProject(tx: Tx, auth: AuthContext, id: string) {
    const project = await tx.project.findFirst({
      where: { AND: [{ id }, this.projectWhere(auth)] },
      include: { members: { where: { membershipId: auth.membershipId! }, select: { role: true } } },
    });
    return assertFound(project, 'Project');
  }

  /** True if the user holds `permission` AND sees all projects or manages/leads this one. */
  canManage(auth: AuthContext, project: { managerId: string | null; members?: { role: string }[] }, permission: PermissionKey = 'projects.update') {
    if (!auth.permissions.has(permission)) return false;
    if (auth.permissions.has('projects.view_all')) return true;
    if (project.managerId && project.managerId === auth.membershipId) return true;
    return (project.members ?? []).some((m) => MANAGING_ROLES.has(m.role));
  }

  assertCanManage(auth: AuthContext, project: { managerId: string | null; members?: { role: string }[] }, permission: PermissionKey = 'projects.update') {
    if (!this.canManage(auth, project, permission)) throw forbidden('Only the project manager, project leads or admins can change this project');
  }

  /** Validates that `membershipId` is an ACTIVE member of the current tenant. */
  async activeMember(tx: Tx, tenantId: string, membershipId: string, label = 'Member') {
    const m = await tx.membership.findFirst({ where: { id: membershipId, tenantId, status: 'ACTIVE' }, select: { id: true } });
    if (!m) throw badRef(`${label} must be an active member of this company`, 'INVALID_MEMBER');
    return m;
  }

  /** Adds the membership to the project team (MEMBER) unless already the manager or a member. */
  async ensureProjectMember(tx: Tx, tenantId: string, project: { id: string; managerId: string | null }, membershipId: string) {
    if (project.managerId === membershipId) return;
    await tx.projectMember.createMany({ data: [{ tenantId, projectId: project.id, membershipId, role: 'MEMBER' }], skipDuplicates: true });
  }
}
