import type { ReactNode } from 'react';
import { PORTAL_STATUS_LABELS, type PortalActivityDto } from '@splec/shared';
import { cn, formatRelative } from '@/lib/utils';
import { usePortalTaskDrawer } from './TaskDrawer';

/** Timeline of client-safe activity (shared by the overview and project pages). */
export function ActivityList({ items, showProject }: { items: PortalActivityDto[]; showProject?: boolean }) {
  const drawer = usePortalTaskDrawer();
  return (
    <ol className="relative space-y-4 border-l pl-5">
      {items.map((a) => (
        <li key={a.id} className="relative text-sm">
          <span
            aria-hidden
            className={cn(
              'absolute -left-[25px] top-1 flex size-2.5 rounded-full border-2 border-card',
              a.kind === 'MILESTONE_COMPLETED' || a.status === 'DONE' ? 'bg-success' : a.kind === 'COMMENT' ? 'bg-info' : 'bg-primary',
            )}
          />
          <p className="leading-snug">
            {a.kind === 'MILESTONE_COMPLETED' && (
              <>
                Milestone <span className="font-medium">{a.milestone?.name}</span> completed
              </>
            )}
            {a.kind === 'TASK_STATUS' && a.task && (
              <>
                <TaskLink onClick={() => drawer.open(a.task!.id)}>{a.task.title}</TaskLink> moved to{' '}
                <span className="font-medium">{a.status ? PORTAL_STATUS_LABELS[a.status] : 'a new stage'}</span>
              </>
            )}
            {a.kind === 'COMMENT' && a.task && (
              <>
                <span className="font-medium">{a.author?.isMe ? 'You' : (a.author?.name ?? 'Someone')}</span> replied on{' '}
                <TaskLink onClick={() => drawer.open(a.task!.id)}>{a.task.title}</TaskLink>
              </>
            )}
          </p>
          {a.excerpt && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">“{a.excerpt}”</p>}
          <p className="mt-0.5 text-xs text-muted-foreground">
            {showProject && `${a.project.name} · `}
            {formatRelative(a.at)}
          </p>
        </li>
      ))}
    </ol>
  );
}

function TaskLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded font-medium text-foreground underline-offset-2 outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </button>
  );
}

