import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { matchNav } from '../navigation';

export interface Crumb {
  label: string;
  to?: string;
}

interface BreadcrumbContextValue {
  /** Label for the last (entity) segment, e.g. a client's name. */
  entityLabel: string | null;
  setEntityLabel: (label: string | null) => void;
}

const BreadcrumbContext = createContext<BreadcrumbContextValue | null>(null);

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [entityLabel, setEntityLabel] = useState<string | null>(null);
  const { pathname } = useLocation();
  useEffect(() => setEntityLabel(null), [pathname]);
  const value = useMemo(() => ({ entityLabel, setEntityLabel }), [entityLabel]);
  return <BreadcrumbContext.Provider value={value}>{children}</BreadcrumbContext.Provider>;
}

/**
 * Detail pages call this to replace the generic "Details" crumb with the entity name:
 * `useBreadcrumb(client?.name)`.
 */
export function useBreadcrumb(label: string | null | undefined) {
  const ctx = useContext(BreadcrumbContext);
  const set = ctx?.setEntityLabel;
  useEffect(() => {
    if (!set) return;
    set(label ?? null);
  }, [label, set]);
}

const STATIC_PAGES: Record<string, Crumb[]> = {
  '/account': [{ label: 'Account settings' }],
  '/notifications': [{ label: 'Notifications' }],
};

const SEGMENT_LABELS: Record<string, string> = { new: 'New', edit: 'Edit' };

export function buildBreadcrumbs(pathname: string, entityLabel: string | null): Crumb[] {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (STATIC_PAGES[clean]) return STATIC_PAGES[clean];
  const match = matchNav(clean);
  if (!match) return [];
  const { item, section } = match;
  const crumbs: Crumb[] = [{ label: section.label }];
  const isSelf = clean === item.path || item.status === 'soon';
  crumbs.push({ label: item.label, to: isSelf ? undefined : item.path });
  if (isSelf) return crumbs;

  const rest = clean.slice(item.path.length).split('/').filter(Boolean);
  let acc = item.path;
  rest.forEach((seg, i) => {
    acc += `/${seg}`;
    const last = i === rest.length - 1;
    const label = SEGMENT_LABELS[seg] ?? (entityLabel || 'Details');
    crumbs.push({ label, to: last ? undefined : acc });
  });
  return crumbs;
}

export function Breadcrumbs({ className }: { className?: string }) {
  const { pathname } = useLocation();
  const ctx = useContext(BreadcrumbContext);
  const crumbs = buildBreadcrumbs(pathname, ctx?.entityLabel ?? null);
  if (crumbs.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className={cn('min-w-0', className)}>
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${c.label}-${i}`} className={cn('flex min-w-0 items-center gap-1', i < crumbs.length - 2 && 'hidden md:flex')}>
              {i > 0 && <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" />}
                {c.to ? (
                  <Link
                    to={c.to}
                    className="truncate rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {c.label}
                  </Link>
                ) : (
                  <span
                    aria-current={last ? 'page' : undefined}
                    className={cn('block truncate', last ? 'font-medium text-foreground' : 'text-muted-foreground')}
                  >
                    {c.label}
                  </span>
                )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
