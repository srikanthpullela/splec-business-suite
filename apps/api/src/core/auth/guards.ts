import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { requestContextStorage } from '../context/request-context';
import { ALLOW_NO_TENANT, ANY_PERMISSIONS, IS_PUBLIC, PLATFORM_ADMIN, REQUIRED_PERMISSIONS } from './auth.decorators';
import { AuthContextService, type ResolvedAuth } from './auth-context.service';
import { TokensService } from './tokens.service';

const tenantStatusByRequest = new WeakMap<object, string | null>();

/** Global guard #1 — authenticates the Bearer access token and builds the request's AuthContext. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokensService,
    private readonly authContext: AuthContextService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException({ message: 'Authentication required', code: 'UNAUTHENTICATED' });
    }
    const payload = await this.tokens.verifyAccessToken(header.slice(7));
    const resolved: ResolvedAuth = await this.authContext.resolve(payload);
    const store = requestContextStorage.getStore();
    if (!store) throw new Error('Request context missing — is the context middleware registered?');
    const { tenantStatus, ...auth } = resolved;
    store.auth = auth;
    tenantStatusByRequest.set(req, tenantStatus);
    return true;
  }
}

/** Global guard #2 — enforces tenant presence, tenant status and permission metadata. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const auth = requestContextStorage.getStore()?.auth;
    if (!auth) throw new UnauthorizedException({ message: 'Authentication required', code: 'UNAUTHENTICATED' });

    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN, targets)) {
      if (!auth.isPlatformAdmin) throw new ForbiddenException({ message: 'Platform administrators only', code: 'FORBIDDEN' });
      return true;
    }

    if (!this.reflector.getAllAndOverride<boolean>(ALLOW_NO_TENANT, targets)) {
      if (!auth.tenantId) throw new ForbiddenException({ message: 'Select or create a company first', code: 'NO_ACTIVE_TENANT' });
      const status = tenantStatusByRequest.get(context.switchToHttp().getRequest());
      if (status === 'SUSPENDED' || status === 'CANCELLED') {
        throw new ForbiddenException({ message: 'This company account is suspended. Contact support.', code: 'TENANT_SUSPENDED' });
      }
    }

    const all = this.reflector.getAllAndOverride<string[]>(REQUIRED_PERMISSIONS, targets) ?? [];
    const any = this.reflector.getAllAndOverride<string[]>(ANY_PERMISSIONS, targets) ?? [];
    if (all.length && !all.every((p) => auth.permissions.has(p))) {
      throw new ForbiddenException({ message: 'You do not have permission to perform this action', code: 'FORBIDDEN', details: { required: all } });
    }
    if (any.length && !any.some((p) => auth.permissions.has(p))) {
      throw new ForbiddenException({ message: 'You do not have permission to perform this action', code: 'FORBIDDEN', details: { requiredAny: any } });
    }
    return true;
  }
}
