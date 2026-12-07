import { Menu, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd, modKey } from '@/components/ui/kbd';
import { Breadcrumbs } from './Breadcrumbs';
import { CompanySwitcher } from './CompanySwitcher';
import { NotificationsBell } from './NotificationsBell';
import { ThemeToggle } from './ThemeToggle';
import { UserMenu } from './UserMenu';
import { TimerWidget } from '@/features/time/TimerWidget';

export function Topbar({ onOpenMobileNav, onOpenSearch }: { onOpenMobileNav: () => void; onOpenSearch: () => void }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-background/70 sm:px-4 lg:px-6">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Open navigation">
        <Menu />
      </Button>
      <Breadcrumbs className="hidden flex-1 sm:block" />
      <div className="flex-1 sm:hidden" />
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenSearch}
          className="hidden h-9 w-56 items-center gap-2 rounded-lg border border-input bg-background px-3 text-sm text-muted-foreground shadow-xs outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:flex lg:w-64"
          aria-label="Search (Command K)"
          aria-keyshortcuts="Meta+K Control+K"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search…</span>
          <span className="flex gap-0.5">
            <Kbd>{modKey}</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onOpenSearch} aria-label="Search">
          <Search />
        </Button>
        <TimerWidget />
        <NotificationsBell />
        <ThemeToggle />
        <div className="mx-1 hidden h-6 w-px bg-border sm:block" />
        <CompanySwitcher />
        <UserMenu />
      </div>
    </header>
  );
}
