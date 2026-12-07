import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Avatar } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';

export function CompanySwitcher({ className }: { className?: string }) {
  const { session, switchTenant } = useAuth();
  const navigate = useNavigate();
  const [switching, setSwitching] = useState<string | null>(null);
  if (!session?.tenant) return null;
  const current = session.tenant;
  const memberships = session.memberships.filter((m) => m.status === 'ACTIVE');

  const onSwitch = async (tenantId: string, name: string) => {
    if (tenantId === current.id) return;
    setSwitching(tenantId);
    try {
      await switchTenant(tenantId);
      toast.success(`Switched to ${name}`);
      navigate('/dashboard');
    } catch (err) {
      toast.error("Couldn't switch company", { description: apiErrorMessage(err) });
    } finally {
      setSwitching(null);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'flex h-9 max-w-56 items-center gap-2 rounded-lg border border-transparent px-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent',
          className,
        )}
        aria-label={`Current company: ${current.name}. Switch company`}
      >
        <Avatar name={current.name} src={current.logoUrl} seed={current.id} size="sm" shape="square" />
        <span className="hidden min-w-0 flex-col leading-tight md:flex">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium">{current.name}</span>
            {current.isDemo && (
              <span className="shrink-0 rounded bg-warning/15 px-1 text-[10px] font-semibold uppercase tracking-wide text-warning">
                Demo
              </span>
            )}
          </span>
          {session.membership && <span className="truncate text-[11px] text-muted-foreground">{session.membership.roleName}</span>}
        </span>
        {switching ? <Spinner className="size-3.5" /> : <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Companies</DropdownMenuLabel>
        {memberships.map((m) => (
          <DropdownMenuItem
            key={m.tenantId}
            onSelect={() => onSwitch(m.tenantId, m.tenantName)}
            disabled={!!switching}
            className="gap-2.5"
          >
            <Avatar name={m.tenantName} seed={m.tenantId} size="sm" shape="square" />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate font-medium text-foreground">{m.tenantName}</span>
              <span className="truncate text-[11px] text-muted-foreground">{m.roleName}</span>
            </span>
            {m.tenantId === current.id && <Check className="!text-primary" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/no-company?new=1')}>
          <Plus /> Create new company
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
