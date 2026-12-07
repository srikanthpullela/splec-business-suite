import { Check, Lock } from 'lucide-react';
import type { PermissionGroup, RoleDto } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

/** Editable permission list for one role, grouped by module. */
export function PermissionEditor({
  groups,
  selected,
  saved,
  disabled,
  onChange,
}: {
  groups: readonly PermissionGroup[];
  selected: ReadonlySet<string>;
  saved: ReadonlySet<string>;
  disabled: boolean;
  onChange: (next: Set<string>) => void;
}) {
  const toggle = (key: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(key);
    else next.delete(key);
    onChange(next);
  };
  const toggleGroup = (g: PermissionGroup, on: boolean) => {
    const next = new Set(selected);
    g.permissions.forEach((p) => (on ? next.add(p.key) : next.delete(p.key)));
    onChange(next);
  };

  return (
    <div className="space-y-4">
      {groups.map((g) => {
        const count = g.permissions.filter((p) => selected.has(p.key)).length;
        const all = count === g.permissions.length;
        const groupId = `perm-group-${g.module}`;
        return (
          <Card key={g.module}>
            <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 py-3">
              <div className="flex items-center gap-3">
                <Checkbox
                  id={groupId}
                  checked={all ? true : count > 0 ? 'indeterminate' : false}
                  disabled={disabled}
                  onCheckedChange={() => toggleGroup(g, !all)}
                  aria-label={`Select all ${g.label} permissions`}
                />
                <label htmlFor={groupId} className="cursor-pointer">
                  <CardTitle className="text-sm">{g.label}</CardTitle>
                </label>
              </div>
              <CardDescription className="tabular-nums">
                {count}/{g.permissions.length}
              </CardDescription>
            </CardHeader>
            <CardContent className="divide-y border-t p-0">
              {g.permissions.map((p) => {
                const id = `perm-${p.key}`;
                const changed = selected.has(p.key) !== saved.has(p.key);
                return (
                  <label
                    key={p.key}
                    htmlFor={id}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-subtle/60',
                      disabled && 'cursor-default hover:bg-transparent',
                      changed && 'bg-primary-soft/40',
                    )}
                  >
                    <Checkbox id={id} checked={selected.has(p.key)} disabled={disabled} onCheckedChange={(v) => toggle(p.key, v === true)} />
                    <span className="flex-1">{p.label}</span>
                    {changed && (
                      <Badge variant={selected.has(p.key) ? 'success' : 'warning'} className="text-[10px]">
                        {selected.has(p.key) ? 'Added' : 'Removed'}
                      </Badge>
                    )}
                    <code className="hidden text-[11px] text-muted-foreground sm:inline">{p.key}</code>
                  </label>
                );
              })}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/** Read-only roles × permissions overview. */
export function MatrixOverview({ groups, roles }: { groups: readonly PermissionGroup[]; roles: RoleDto[] }) {
  return (
    <Card className="overflow-hidden">
      <div className="max-h-[70vh] overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 top-0 z-20 min-w-56 border-b bg-card px-4 py-3 text-left font-medium">
                Permission
              </th>
              {roles.map((r) => (
                <th key={r.id} scope="col" className="sticky top-0 z-10 min-w-24 border-b bg-card px-2 py-3 text-center text-xs font-medium">
                  <div className="flex flex-col items-center gap-1">
                    <span className="flex items-center gap-1">
                      {r.isLocked && <Lock className="size-3 text-muted-foreground" aria-label="Locked" />}
                      {r.name}
                    </span>
                    <span className="font-normal text-muted-foreground">{r.memberCount} members</span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <MatrixGroup key={g.module} group={g} roles={roles} />
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function MatrixGroup({ group, roles }: { group: PermissionGroup; roles: RoleDto[] }) {
  return (
    <>
      <tr>
        <th scope="rowgroup" colSpan={roles.length + 1} className="sticky left-0 border-b bg-subtle px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {group.label}
        </th>
      </tr>
      {group.permissions.map((p) => (
        <tr key={p.key} className="hover:bg-subtle/50">
          <th scope="row" className="sticky left-0 border-b bg-card px-4 py-2 text-left font-normal">
            {p.label}
          </th>
          {roles.map((r) => (
            <td key={r.id} className="border-b px-2 py-2 text-center">
              {r.permissions.includes(p.key as never) ? (
                <Check className="mx-auto size-4 text-success" aria-label="Granted" />
              ) : (
                <span className="text-muted-foreground/40" aria-label="Not granted">
                  ·
                </span>
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
