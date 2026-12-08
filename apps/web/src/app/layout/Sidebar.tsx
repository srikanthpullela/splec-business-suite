import { useMemo } from 'react';
import { Link, NavLink } from 'react-router';
import { Crown, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { describeSubscription } from '@/lib/subscription';
import { cn } from '@/lib/utils';
import { ElqyraLogo, ElqyraMark } from '@/components/brand';
import { Tooltip } from '@/components/ui/tooltip';
import { filterNavigation, NAV_SECTIONS, type NavItem } from '../navigation';

export interface SidebarProps {
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /** Called after a link is followed (used to close the mobile drawer). */
  onNavigate?: () => void;
  mobile?: boolean;
}

export function Sidebar({ collapsed = false, onToggleCollapsed, onNavigate, mobile }: SidebarProps) {
  const { session } = useAuth();
  const sections = useMemo(
    () =>
      filterNavigation(NAV_SECTIONS, {
        permissions: session?.permissions ?? [],
        isPlatformAdmin: !!session?.user.isPlatformAdmin,
      }),
    [session?.permissions, session?.user.isPlatformAdmin],
  );

  return (
    // `dark` scope: the sidebar is night in both themes, so its contents use the dark-theme tokens.
    <div className="dark flex h-full flex-col bg-sidebar text-sidebar-foreground [color-scheme:dark]">
      <div className={cn('flex h-14 shrink-0 items-center border-b border-sidebar-border', collapsed ? 'justify-center px-2' : 'justify-between px-4')}>
        <Link
          to="/dashboard"
          onClick={onNavigate}
          className="rounded-md text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Elqyra — go to dashboard"
        >
          {collapsed ? <ElqyraMark className="size-8" decorative /> : <ElqyraLogo />}
        </Link>
        {!mobile && !collapsed && onToggleCollapsed && (
          <Tooltip content="Collapse sidebar" side="right">
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label="Collapse sidebar"
              className="rounded-md p-1.5 text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PanelLeftClose className="size-4" />
            </button>
          </Tooltip>
        )}
      </div>

      <nav aria-label="Main" className={cn('flex-1 overflow-y-auto overflow-x-hidden py-3', collapsed ? 'px-2' : 'px-3')}>
        {sections.map((section, si) => (
          <div key={section.id} className={cn(si > 0 && (collapsed ? 'mt-2 border-t border-sidebar-border pt-2' : 'mt-5'))}>
            {!collapsed && (
              <h2 className="mb-1 px-2 font-sans text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted">{section.label}</h2>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.id}>
                  <SidebarLink item={item} collapsed={collapsed} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <SidebarFooter collapsed={collapsed} onToggleCollapsed={mobile ? undefined : onToggleCollapsed} onNavigate={onNavigate} />
    </div>
  );
}

function SidebarLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  const soon = item.status === 'soon';
  const link = (
    <NavLink
      to={item.path}
      end={item.path === '/crm' || item.path === '/integrations' || item.path === '/platform'}
      onClick={onNavigate}
      aria-label={collapsed ? `${item.label}${soon ? ' (coming soon)' : ''}` : undefined}
      className={({ isActive }) =>
        cn(
          'group relative flex h-8 items-center gap-2.5 rounded-lg text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
          collapsed ? 'justify-center px-0' : 'px-2',
          isActive
            ? 'bg-sidebar-active text-sidebar-active-foreground'
            : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
          soon && !isActive && 'text-sidebar-muted',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && !collapsed && (
            <span aria-hidden className="absolute -left-3 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary" />
          )}
          <Icon className={cn('size-4 shrink-0', isActive ? 'text-sidebar-active-foreground' : 'opacity-80 group-hover:opacity-100')} />
          {!collapsed && <span className="truncate">{item.label}</span>}
          {!collapsed && soon && (
            <span className="ml-auto rounded-full border border-sidebar-border px-1.5 py-px text-[10px] font-medium leading-4 text-sidebar-muted">
              Soon
            </span>
          )}
        </>
      )}
    </NavLink>
  );
  if (!collapsed) return link;
  return (
    <Tooltip content={soon ? `${item.label} · Coming soon` : item.label} side="right">
      {link}
    </Tooltip>
  );
}

function SidebarFooter({
  collapsed,
  onToggleCollapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onToggleCollapsed?: () => void;
  onNavigate?: () => void;
}) {
  const { session, can } = useAuth();
  const sub = describeSubscription(session?.subscription);
  const toneCls = {
    default: 'bg-primary-soft text-primary-soft-foreground',
    info: 'bg-primary-soft text-primary-soft-foreground',
    warning: 'bg-warning/15 text-warning',
    danger: 'bg-destructive/12 text-destructive',
    neutral: 'bg-muted text-muted-foreground',
  } as const;
  const target = can('subscription.view') ? '/settings/subscription' : undefined;

  const planBadge = sub ? (
    target ? (
      <Link
        to={target}
        onClick={onNavigate}
        className="flex min-w-0 items-center gap-2 rounded-lg p-2 outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={collapsed ? sub.label : undefined}
      >
        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md', toneCls[sub.tone])}>
          <Crown className="size-3.5" />
        </span>
        {!collapsed && <span className="truncate text-xs font-medium">{sub.label}</span>}
      </Link>
    ) : (
      <div className="flex min-w-0 items-center gap-2 p-2">
        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md', toneCls[sub.tone])}>
          <Crown className="size-3.5" />
        </span>
        {!collapsed && <span className="truncate text-xs font-medium">{sub.label}</span>}
      </div>
    )
  ) : null;

  return (
    <div className={cn('shrink-0 border-t border-sidebar-border', collapsed ? 'flex flex-col items-center gap-1 p-2' : 'p-2')}>
      {planBadge && (collapsed ? <Tooltip content={sub?.label} side="right">{planBadge}</Tooltip> : planBadge)}
      {collapsed && onToggleCollapsed && (
        <Tooltip content="Expand sidebar" side="right">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Expand sidebar"
            className="rounded-md p-2 text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PanelLeftOpen className="size-4" />
          </button>
        </Tooltip>
      )}
    </div>
  );
}
