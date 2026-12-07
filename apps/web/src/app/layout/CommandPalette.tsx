import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { useNavigate } from 'react-router';
import { Command } from 'cmdk';
import {
  Building,
  CornerDownLeft,
  FileText,
  FolderKanban,
  Laptop,
  LogOut,
  Moon,
  Plus,
  Search,
  SquareCheckBig,
  Sun,
  Target,
  UserRound,
  Users,
} from 'lucide-react';
import type { PermissionKey } from '@splec/shared';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue } from '@/lib/hooks';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { Spinner } from '@/components/ui/spinner';
import { useGlobalSearch, type SearchResultType } from '@/features/search/api';
import { filterNavigation, NAV_SECTIONS } from '../navigation';

interface QuickAction {
  id: string;
  label: string;
  to: string;
  icon: ComponentType<{ className?: string }>;
  perms: PermissionKey[];
  keywords: string;
}

export const QUICK_ACTIONS: QuickAction[] = [
  { id: 'new-project', label: 'Create project', to: '/projects?new=1', icon: FolderKanban, perms: ['projects.create'], keywords: 'new project' },
  { id: 'new-lead', label: 'Add lead', to: '/crm/leads?new=1', icon: Target, perms: ['leads.create'], keywords: 'new lead prospect deal' },
  { id: 'new-client', label: 'Add client', to: '/crm/clients?new=1', icon: Building, perms: ['clients.create'], keywords: 'new client customer' },
  { id: 'new-task', label: 'Create task', to: '/tasks?new=1', icon: SquareCheckBig, perms: ['tasks.create'], keywords: 'new task issue bug story' },
  { id: 'new-invoice', label: 'Create invoice', to: '/finance/invoices/new', icon: FileText, perms: ['invoices.create'], keywords: 'new invoice bill gst' },
  { id: 'invite', label: 'Invite employee', to: '/people/employees?new=1', icon: Users, perms: ['employees.invite'], keywords: 'invite team member employee' },
  { id: 'new-expense', label: 'Record expense', to: '/finance/expenses?new=1', icon: Plus, perms: ['expenses.create'], keywords: 'new expense spend' },
];

const RESULT_ICONS: Record<SearchResultType, ComponentType<{ className?: string }>> = {
  client: Building,
  lead: Target,
  project: FolderKanban,
  task: SquareCheckBig,
  employee: UserRound,
  invoice: FileText,
};

const RESULT_LABELS: Record<SearchResultType, string> = {
  client: 'Client',
  lead: 'Lead',
  project: 'Project',
  task: 'Task',
  employee: 'Employee',
  invoice: 'Invoice',
};

function matches(query: string, ...fields: (string | undefined)[]): boolean {
  if (!query) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

const itemCls =
  'flex h-10 cursor-pointer select-none items-center gap-3 rounded-lg px-3 text-sm text-foreground/90 outline-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground';
const groupCls =
  '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground';

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const { session, can, logout } = useAuth();
  const { setTheme } = useTheme();
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 220);
  const search = useGlobalSearch(open ? debounced : '');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const sections = useMemo(
    () =>
      filterNavigation(NAV_SECTIONS, {
        permissions: session?.permissions ?? [],
        isPlatformAdmin: !!session?.user.isPlatformAdmin,
      }),
    [session?.permissions, session?.user.isPlatformAdmin],
  );

  const q = query.trim();
  const pages = sections.flatMap((s) =>
    s.items.filter((i) => matches(q, i.label, s.label, i.description, i.keywords?.join(' '))).map((i) => ({ ...i, section: s.label })),
  );
  const actions = QUICK_ACTIONS.filter((a) => can(...a.perms) && matches(q, a.label, a.keywords));
  const results = q.length >= 2 ? (search.data?.results ?? []) : [];
  const searching = q.length >= 2 && (search.isFetching || debounced !== query);

  const go = (to: string) => {
    onOpenChange(false);
    navigate(to);
  };

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  const nothing = pages.length === 0 && actions.length === 0 && results.length === 0 && !searching;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent hideClose className="top-[12vh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 sm:top-[15vh]">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Search pages, records and actions</DialogDescription>
        <Command shouldFilter={false} loop label="Command palette" className="flex max-h-[min(32rem,70vh)] flex-col">
          <div className="flex items-center gap-2 border-b px-4">
            <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Search pages, clients, projects, tasks…"
              className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            {searching && <Spinner className="size-3.5" label="Searching" />}
            <Kbd>Esc</Kbd>
          </div>
          <Command.List className="flex-1 overflow-y-auto p-2">
            {nothing && (
              <div className="px-3 py-10 text-center text-sm text-muted-foreground">
                No matches for “{q}”.
              </div>
            )}

            {results.length > 0 && (
              <Command.Group heading="Records" className={groupCls}>
                {results.map((r) => {
                  const Icon = RESULT_ICONS[r.type] ?? Search;
                  return (
                    <Command.Item key={`${r.type}-${r.id}`} value={`result-${r.type}-${r.id}`} onSelect={() => go(r.url)} className={itemCls}>
                      <Icon />
                      <span className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span className="truncate">{r.title}</span>
                        {r.subtitle && <span className="truncate text-xs text-muted-foreground">{r.subtitle}</span>}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{RESULT_LABELS[r.type] ?? r.type}</span>
                    </Command.Item>
                  );
                })}
              </Command.Group>
            )}

            {actions.length > 0 && (
              <Command.Group heading="Quick actions" className={groupCls}>
                {actions.map((a) => (
                  <Command.Item key={a.id} value={`action-${a.id}`} onSelect={() => go(a.to)} className={itemCls}>
                    <a.icon />
                    <span className="flex-1">{a.label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {pages.length > 0 && (
              <Command.Group heading="Go to" className={groupCls}>
                {pages.map((p) => (
                  <Command.Item key={p.id} value={`page-${p.id}`} onSelect={() => go(p.path)} className={itemCls}>
                    <p.icon />
                    <span className="flex-1 truncate">{p.label}</span>
                    {p.status === 'soon' ? (
                      <span className="rounded-full border px-1.5 text-[10px] text-muted-foreground">Soon</span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">{p.section}</span>
                    )}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {matches(q, 'theme appearance light dark system account settings profile sign out logout') && (
              <Command.Group heading="General" className={groupCls}>
                {matches(q, 'account settings profile password') && (
                  <Command.Item value="account" onSelect={() => go('/account')} className={itemCls}>
                    <UserRound /> Account settings
                  </Command.Item>
                )}
                {matches(q, 'theme appearance light') && (
                  <Command.Item value="theme-light" onSelect={() => run(() => setTheme('light'))} className={itemCls}>
                    <Sun /> Switch to light theme
                  </Command.Item>
                )}
                {matches(q, 'theme appearance dark') && (
                  <Command.Item value="theme-dark" onSelect={() => run(() => setTheme('dark'))} className={itemCls}>
                    <Moon /> Switch to dark theme
                  </Command.Item>
                )}
                {matches(q, 'theme appearance system') && (
                  <Command.Item value="theme-system" onSelect={() => run(() => setTheme('system'))} className={itemCls}>
                    <Laptop /> Use system theme
                  </Command.Item>
                )}
                {matches(q, 'sign out logout') && (
                  <Command.Item
                    value="logout"
                    onSelect={() =>
                      run(async () => {
                        await logout();
                        navigate('/login', { replace: true });
                      })
                    }
                    className={itemCls}
                  >
                    <LogOut /> Sign out
                  </Command.Item>
                )}
              </Command.Group>
            )}
          </Command.List>
          <div className={cn('flex items-center gap-4 border-t bg-subtle px-4 py-2 text-[11px] text-muted-foreground')}>
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>
                <CornerDownLeft className="size-3" />
              </Kbd>
              open
            </span>
            {q.length >= 2 && search.isError && <span className="ml-auto">Record search is unavailable right now</span>}
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
