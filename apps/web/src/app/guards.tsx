import type { ReactNode } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router';
import type { PermissionKey } from '@splec/shared';
import { useAuth } from '@/lib/auth';
import { safeRedirect } from '@/lib/utils';
import { ElqyraMark } from '@/components/brand';
import { ForbiddenState } from '@/features/misc/ForbiddenPage';

export function FullScreenLoader() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4" role="status" aria-live="polite">
      <ElqyraMark className="size-10 animate-pulse" decorative />
      <span className="sr-only">Loading Elqyra</span>
    </div>
  );
}

/** Requires a signed-in user. With `requireCompany` (default), also requires an active company. */
export function RequireAuth({ children, requireCompany = true }: { children: ReactNode; requireCompany?: boolean }) {
  const { status, session } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'anonymous' || !session) {
    const next = location.pathname + location.search;
    return <Navigate to={`/login${next && next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`} replace />;
  }
  if (requireCompany && !session.tenant) return <Navigate to="/no-company" replace />;
  return <>{children}</>;
}

/** For login/register pages: bounce signed-in users into the app. */
export function RequireGuest({ children }: { children: ReactNode }) {
  const { status, session } = useAuth();
  const [sp] = useSearchParams();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'authenticated' && session) {
    return <Navigate to={session.tenant ? safeRedirect(sp.get('next')) : '/no-company'} replace />;
  }
  return <>{children}</>;
}

/** Renders a friendly 403 when the user has none of `perms`. Empty/undefined perms = allowed. */
export function RequirePermission({ perms, children }: { perms?: PermissionKey[]; children: ReactNode }) {
  const { can } = useAuth();
  if (perms && perms.length > 0 && !can(...perms)) return <ForbiddenState />;
  return <>{children}</>;
}

export function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  if (!session?.user.isPlatformAdmin) {
    return <ForbiddenState description="This area is only available to Elqyra platform administrators." />;
  }
  return <>{children}</>;
}
