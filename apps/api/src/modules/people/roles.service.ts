import { Injectable } from '@nestjs/common';
import type { Role } from '@prisma/client';
import { ALL_PERMISSIONS, isPermissionKey, PERMISSION_GROUPS, type RoleDto, type roleSchema, type updateRoleSchema } from '@splec/shared';
import type { z } from 'zod';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden } from '../../core/errors/app-errors';
import { changesOf } from './people.util';

type RoleData = z.output<typeof roleSchema>;
type UpdateRoleData = z.output<typeof updateRoleSchema>;

const OWNER_PERMISSIONS = ALL_PERMISSIONS.filter((p) => p !== 'portal.access');

type RoleWithCounts = Role & { _count: { memberships: number; invitations: number } };

export function toRoleDto(r: RoleWithCounts): RoleDto {
  const isOwner = r.key === 'owner';
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    isLocked: isOwner,
    // Owners always hold every permission (see AuthContextService), regardless of the stored list.
    permissions: isOwner ? OWNER_PERMISSIONS : r.permissions.filter(isPermissionKey),
    memberCount: r._count.memberships,
    pendingInvitations: r._count.invitations,
  };
}

const roleCounts = {
  _count: {
    select: {
      memberships: { where: { status: 'ACTIVE' as const } },
      invitations: { where: { status: 'PENDING' as const } },
    },
  },
};

function slugify(name: string) {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'role'
  );
}

@Injectable()
export class RolesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  permissionCatalog() {
    return PERMISSION_GROUPS;
  }

  list(): Promise<RoleDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const roles = await tx.role.findMany({
        where: { tenantId: auth.tenantId! },
        include: roleCounts,
        orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
      });
      return roles.map(toRoleDto);
    });
  }

  private async load(tx: Tx, id: string) {
    const auth = requireAuth();
    return assertFound(await tx.role.findFirst({ where: { id, tenantId: auth.tenantId! }, include: roleCounts }), 'Role');
  }

  create(input: RoleData): Promise<RoleDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const nameTaken = await tx.role.findFirst({ where: { tenantId: auth.tenantId!, name: { equals: input.name, mode: 'insensitive' } } });
      if (nameTaken) throw conflict(`A role named "${input.name}" already exists`, 'DUPLICATE_NAME');
      const base = slugify(input.name);
      let key = base;
      for (let i = 2; await tx.role.findFirst({ where: { tenantId: auth.tenantId!, key }, select: { id: true } }); i++) key = `${base}_${i}`;
      const role = await tx.role.create({
        data: { tenantId: auth.tenantId!, key, name: input.name, description: input.description ?? null, isSystem: false, permissions: input.permissions },
      });
      await this.audit.record(tx, {
        action: 'role.created',
        entityType: 'role',
        entityId: role.id,
        summary: `Created role ${role.name} (${role.permissions.length} permissions)`,
        changes: { permissions: role.permissions },
      });
      return toRoleDto(await this.load(tx, role.id));
    });
  }

  update(id: string, input: UpdateRoleData): Promise<RoleDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const before = await this.load(tx, id);
      if (before.key === 'owner') {
        throw forbidden('The Company Owner role always has full access and cannot be changed', 'ROLE_LOCKED');
      }
      if (input.name && input.name.toLowerCase() !== before.name.toLowerCase()) {
        const taken = await tx.role.findFirst({
          where: { tenantId: auth.tenantId!, id: { not: id }, name: { equals: input.name, mode: 'insensitive' } },
        });
        if (taken) throw conflict(`A role named "${input.name}" already exists`, 'DUPLICATE_NAME');
      }
      // Removing roles.manage from your own role would lock you out of this screen.
      if (input.permissions && auth.membershipId && !auth.isOwner && !input.permissions.includes('roles.manage')) {
        const mine = await tx.membership.findFirst({ where: { id: auth.membershipId, tenantId: auth.tenantId! }, select: { roleId: true } });
        if (mine?.roleId === id) {
          throw forbidden('You cannot remove "Create & edit custom roles" from your own role', 'SELF_LOCKOUT');
        }
      }
      const after = await tx.role.update({ where: { id }, data: input });
      const { _count, ...beforeRow } = before;
      const added = input.permissions?.filter((p) => !beforeRow.permissions.includes(p)) ?? [];
      const removed = input.permissions ? beforeRow.permissions.filter((p) => !input.permissions!.includes(p as never)) : [];
      await this.audit.record(tx, {
        action: 'role.updated',
        entityType: 'role',
        entityId: id,
        summary: `Updated role ${after.name}${input.permissions ? ` (+${added.length} / −${removed.length} permissions)` : ''}`,
        changes: { ...changesOf({ name: beforeRow.name, description: beforeRow.description }, { name: after.name, description: after.description }), ...(input.permissions ? { permissions: { added, removed } } : {}) },
      });
      return toRoleDto(await this.load(tx, id));
    });
  }

  remove(id: string): Promise<void> {
    return this.db.tenant(async (tx) => {
      const role = await this.load(tx, id);
      if (role.isSystem) throw forbidden('System roles cannot be deleted', 'ROLE_SYSTEM');
      const auth = requireAuth();
      const members = await tx.membership.count({ where: { tenantId: auth.tenantId!, roleId: id, status: { not: 'REMOVED' } } });
      if (members > 0) throw conflict(`Reassign the ${members} member(s) using this role before deleting it`, 'ROLE_IN_USE');
      if (role._count.invitations > 0) throw conflict('Revoke pending invitations for this role before deleting it', 'ROLE_IN_USE');
      // Historical (revoked/expired/accepted) invitations still reference the role.
      const anyInvites = await tx.invitation.count({ where: { tenantId: auth.tenantId!, roleId: id } });
      const removedMembers = await tx.membership.count({ where: { tenantId: auth.tenantId!, roleId: id } });
      if (anyInvites > 0 || removedMembers > 0) {
        const fallback = await tx.role.findFirst({ where: { tenantId: auth.tenantId!, key: 'employee' } });
        if (!fallback) throw conflict('This role is referenced by past invitations and cannot be deleted', 'ROLE_IN_USE');
        await tx.invitation.updateMany({ where: { tenantId: auth.tenantId!, roleId: id }, data: { roleId: fallback.id } });
        await tx.membership.updateMany({ where: { tenantId: auth.tenantId!, roleId: id }, data: { roleId: fallback.id } });
      }
      await tx.role.delete({ where: { id } });
      await this.audit.record(tx, { action: 'role.deleted', entityType: 'role', entityId: id, summary: `Deleted role ${role.name}` });
    });
  }
}
