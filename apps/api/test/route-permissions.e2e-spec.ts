import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ANY_PERMISSIONS, IS_PUBLIC, PLATFORM_ADMIN, REQUIRED_PERMISSIONS } from '../src/core/auth/auth.decorators';
import { createTestApp } from './helpers';

/**
 * Security regression test: every route must be explicitly classified. Routes without a
 * permission decorator are reachable by ANY member of a company — including portal-only
 * client users — so each one must be reviewed and listed here on purpose.
 */
const MEMBER_LEVEL_ALLOWLIST = new Set<string>([
  // Own session/account (no company data)
  'GET /auth/me',
  'PATCH /auth/me',
  'POST /auth/switch-tenant',
  'POST /auth/resend-verification',
  'POST /auth/secondary-email/test',
  'POST /auth/change-password',
  'POST /auth/mfa/setup',
  'POST /auth/mfa/enable',
  'POST /auth/mfa/disable',
  'POST /companies',
  // Own notifications (recipient-scoped)
  'GET /notifications',
  'GET /notifications/unread-count',
  'POST /notifications/:id/read',
  'POST /notifications/read-all',
  'DELETE /notifications/:id',
  // Search filters every result type by the caller's permissions & visibility
  'GET /search',
  // Public plan catalogue (prices/limits only)
  'GET /plans',
]);

interface RouteInfo {
  key: string;
  kind: 'public' | 'platform' | 'permission' | 'member';
}

function collectRoutes(app: NestExpressApplication): RouteInfo[] {
  const routes: RouteInfo[] = [];
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype as (new (...args: unknown[]) => unknown) | undefined;
      if (!ctrl?.prototype) continue;
      const prefixes = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '');
      for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
        const handler = (ctrl.prototype as Record<string, unknown>)[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const paths = Reflect.getMetadata(PATH_METADATA, handler);
        if (paths === undefined) continue;
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
        const meta = (k: string) => Reflect.getMetadata(k, handler) ?? Reflect.getMetadata(k, ctrl);
        const kind: RouteInfo['kind'] = meta(IS_PUBLIC)
          ? 'public'
          : meta(PLATFORM_ADMIN)
            ? 'platform'
            : (meta(REQUIRED_PERMISSIONS)?.length ?? 0) + (meta(ANY_PERMISSIONS)?.length ?? 0) > 0
              ? 'permission'
              : 'member';
        for (const prefix of prefixes) {
          for (const p of ([] as string[]).concat(paths)) {
            const path = `/${[prefix, p].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
            routes.push({ key: `${method} ${path}`, kind });
          }
        }
      }
    }
  }
  return routes;
}

describe('Route permission coverage (security)', () => {
  let app: NestExpressApplication;
  let routes: RouteInfo[];

  beforeAll(async () => {
    app = await createTestApp();
    routes = collectRoutes(app);
  });

  afterAll(async () => app.close());

  it('discovers the API surface', () => {
    expect(routes.length).toBeGreaterThan(150);
  });

  it('has no unreviewed member-level routes (reachable by any company member incl. clients)', () => {
    const unreviewed = routes.filter((r) => r.kind === 'member' && !MEMBER_LEVEL_ALLOWLIST.has(r.key)).map((r) => r.key);
    expect(unreviewed).toEqual([]);
  });

  it('public routes are limited to auth flows, health, share links and provider webhooks', () => {
    const allowed = [/^\w+ \/auth\//, /^GET \/health$/, /^\w+ \/public\//, /^\w+ \/webhooks\//, /^\w+ \/invitations\/token\//];
    const unexpected = routes.filter((r) => r.kind === 'public' && !allowed.some((re) => re.test(r.key))).map((r) => r.key);
    expect(unexpected).toEqual([]);
  });
});
