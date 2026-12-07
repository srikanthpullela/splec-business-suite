import { SetMetadata, applyDecorators, createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse } from '@nestjs/swagger';
import type { PermissionKey } from '@splec/shared';
import { currentAuth, type AuthContext } from '../context/request-context';

export const IS_PUBLIC = 'splec:isPublic';
export const REQUIRED_PERMISSIONS = 'splec:requiredPermissions';
export const ANY_PERMISSIONS = 'splec:anyPermissions';
export const PLATFORM_ADMIN = 'splec:platformAdmin';
export const ALLOW_NO_TENANT = 'splec:allowNoTenant';

/** Route does not require authentication. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Requires ALL listed permissions in the active company. */
export const RequirePermissions = (...permissions: PermissionKey[]) =>
  applyDecorators(
    SetMetadata(REQUIRED_PERMISSIONS, permissions),
    ApiBearerAuth(),
    ApiForbiddenResponse({ description: `Requires: ${permissions.join(' + ')}` }),
  );

/** Requires AT LEAST ONE of the listed permissions in the active company. */
export const RequireAnyPermission = (...permissions: PermissionKey[]) =>
  applyDecorators(
    SetMetadata(ANY_PERMISSIONS, permissions),
    ApiBearerAuth(),
    ApiForbiddenResponse({ description: `Requires any of: ${permissions.join(' | ')}` }),
  );

/** Platform Super Admin only (SaaS operator). Never grants access to tenant business data. */
export const PlatformAdminOnly = () => applyDecorators(SetMetadata(PLATFORM_ADMIN, true), ApiBearerAuth());

/** Authenticated route that also works when the user has no active company. */
export const AllowNoTenant = () => SetMetadata(ALLOW_NO_TENANT, true);

/** Injects the authenticated request context. */
export const Auth = createParamDecorator((_data: unknown, _ctx: ExecutionContext): AuthContext => {
  const auth = currentAuth();
  if (!auth) throw new UnauthorizedException();
  return auth;
});

/** Convenience: current auth or throw (for services). */
export function requireAuth(): AuthContext {
  const auth = currentAuth();
  if (!auth) throw new UnauthorizedException();
  return auth;
}

/** True if the current user holds the permission in the active company. */
export function can(permission: PermissionKey): boolean {
  return currentAuth()?.permissions.has(permission) ?? false;
}
