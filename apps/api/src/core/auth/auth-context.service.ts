import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ALL_PERMISSIONS, isPermissionKey } from '@splec/shared';
import type { AuthContext } from '../context/request-context';
import { Db } from '../db/db.service';
import { PrismaService } from '../db/prisma.service';
import type { AccessTokenPayload } from './tokens.service';

const OWNER_PERMISSIONS = ALL_PERMISSIONS.filter((p) => p !== 'portal.access');

export interface ResolvedAuth extends AuthContext {
  tenantStatus: string | null;
}

/**
 * Turns a verified access token into an AuthContext. The membership is re-checked on
 * every request, so removing someone from a company takes effect immediately.
 */
@Injectable()
export class AuthContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly db: Db,
  ) {}

  async resolve(payload: AccessTokenPayload): Promise<ResolvedAuth> {
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException({ message: 'Account is not active', code: 'USER_INACTIVE' });
    }
    const base = {
      userId: user.id,
      email: user.email,
      name: `${user.firstName} ${user.lastName}`.trim(),
      isPlatformAdmin: user.platformRole === 'SUPER_ADMIN',
      sessionFamilyId: payload.fid ?? null,
    };
    if (!payload.tid || !payload.mid) {
      return { ...base, tenantId: null, membershipId: null, roleKey: null, isOwner: false, permissions: new Set(), tenantStatus: null };
    }
    const membership = await this.db.tenant(
      (tx) =>
        tx.membership.findFirst({
          where: { id: payload.mid!, userId: user.id, tenantId: payload.tid! },
          include: { role: true, tenant: true },
        }),
      { tenantId: payload.tid, userId: user.id },
    );
    if (!membership || membership.status !== 'ACTIVE' || membership.tenant.deletedAt) {
      throw new UnauthorizedException({ message: 'You no longer have access to this company', code: 'MEMBERSHIP_INACTIVE' });
    }
    const permissions = membership.isOwner
      ? OWNER_PERMISSIONS
      : membership.role.permissions.filter(isPermissionKey);
    return {
      ...base,
      tenantId: membership.tenantId,
      membershipId: membership.id,
      roleKey: membership.role.key,
      isOwner: membership.isOwner,
      permissions: new Set(permissions),
      tenantStatus: membership.tenant.status,
    };
  }
}
