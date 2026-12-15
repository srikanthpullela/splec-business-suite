import type { IdeaGroupRef } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export function GroupDot({ color, className }: { color: string | null | undefined; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2.5 shrink-0 rounded-full bg-muted-foreground/40 ring-1 ring-black/10 ring-inset dark:ring-white/35', className)}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

export function GroupBadge({ group, className }: { group: IdeaGroupRef; className?: string }) {
  return (
    <Badge variant="outline" className={cn('max-w-full gap-1.5 font-normal', className)}>
      <GroupDot color={group.color} className="size-2" />
      <span className="truncate">{group.name}</span>
    </Badge>
  );
}
