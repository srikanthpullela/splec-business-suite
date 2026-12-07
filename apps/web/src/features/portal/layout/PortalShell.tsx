import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { FileSignature, FolderKanban, LayoutDashboard, LifeBuoy, LogOut, Mail, Menu, Phone, Receipt, UserRound } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { cn, fullName } from '@/lib/utils';
import { ThemeToggle } from '@/app/layout/ThemeToggle';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { PortalTaskDrawer } from '../components/TaskDrawer';
import { usePortal } from '../lib';
import { BrandMark } from './BrandMark';
import { PortalBell } from './PortalBell';

export function usePortalNav() {
  const me = usePortal();
  return [
    { to: '/portal', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/portal/projects', label: 'Projects', icon: FolderKanban },
    { to: '/portal/invoices', label: 'Invoices', icon: Receipt, badge: me.counts.unpaidInvoices },
    ...(me.features.quotes ? [{ to: '/portal/quotes', label: 'Quotes', icon: FileSignature, badge: me.counts.pendingQuotes }] : []),
    { to: '/portal/support', label: 'Support', icon: LifeBuoy },
  ];
}

/** Customer-facing layout: branded top bar, horizontal navigation, no internal sidebar. */
export function PortalShell() {
  const me = usePortal();
  const nav = usePortalNav();
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <div className="flex min-h-dvh flex-col bg-subtle">
      <a href="#portal-main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75 print:hidden">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Link to="/portal" className="flex min-w-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <BrandMark company={me.company} />
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[15px] font-semibold">{me.company.name}</span>
              <span className="block truncate text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Client portal</span>
            </span>
          </Link>
          <nav aria-label="Portal" className="ml-6 hidden items-center gap-1 md:flex">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'relative flex h-16 items-center gap-1.5 px-3 text-sm font-medium transition-colors outline-none focus-visible:text-foreground',
                    isActive ? 'text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary' : 'text-muted-foreground hover:text-foreground',
                  )
                }
              >
                {item.label}
                {!!item.badge && (
                  <span className="rounded-full bg-primary-soft px-1.5 text-[11px] font-semibold tabular-nums text-primary-soft-foreground">{item.badge}</span>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-0.5">
            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
            <PortalBell />
            <PortalUserMenu />
            <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
              <Menu />
            </Button>
          </div>
        </div>
      </header>

      <main id="portal-main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>

      <footer className="border-t bg-background print:hidden">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-medium text-foreground">{me.company.name}</span>
            {me.company.email && (
              <a href={`mailto:${me.company.email}`} className="inline-flex items-center gap-1 hover:text-foreground">
                <Mail className="size-3.5" /> {me.company.email}
              </a>
            )}
            {me.company.phone && (
              <a href={`tel:${me.company.phone}`} className="inline-flex items-center gap-1 hover:text-foreground">
                <Phone className="size-3.5" /> {me.company.phone}
              </a>
            )}
          </div>
          <span>Secure client portal · Powered by Splec Business Suite</span>
        </div>
      </footer>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" size="sm">
          <SheetHeader>
            <div className="flex items-center gap-2.5">
              <BrandMark company={me.company} />
              <div className="min-w-0">
                <SheetTitle className="truncate">{me.company.name}</SheetTitle>
                <SheetDescription>Client portal · {me.client.name}</SheetDescription>
              </div>
            </div>
          </SheetHeader>
          <SheetBody className="space-y-6">
            <nav aria-label="Portal" className="flex flex-col gap-1">
              {nav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                      isActive ? 'bg-primary-soft text-primary-soft-foreground' : 'text-foreground/80 hover:bg-accent',
                    )
                  }
                >
                  <item.icon className="size-4" />
                  <span className="flex-1">{item.label}</span>
                  {!!item.badge && <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground">{item.badge}</span>}
                </NavLink>
              ))}
            </nav>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <span className="text-sm text-muted-foreground">Appearance</span>
              <ThemeToggle />
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>

      <PortalTaskDrawer />
    </div>
  );
}

function PortalUserMenu() {
  const { session, logout } = useAuth();
  const me = usePortal();
  const navigate = useNavigate();
  if (!session) return null;
  const name = fullName(session.user) || me.user.name || session.user.email;

  const signOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="ml-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        aria-label={`Account menu for ${name}`}
      >
        <Avatar name={name} src={session.user.avatarUrl} seed={session.user.id} size="md" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-medium text-foreground">{name}</p>
            <p className="truncate text-xs text-muted-foreground">{session.user.email}</p>
            <p className="mt-1 truncate text-xs text-muted-foreground">{me.client.name}</p>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/portal/account')}>
          <UserRound /> Account & security
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
