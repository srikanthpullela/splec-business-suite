import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarDays, LifeBuoy, MessageSquare, Send, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { PORTAL_PRIORITY_LABELS, type PortalCommentDto, type PortalTaskDetailDto } from '@splec/shared';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { cn, formatDate, formatDateTime, formatRelative } from '@/lib/utils';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Kbd, modKey } from '@/components/ui/kbd';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAddPortalComment, usePortalTask } from '../api';
import { TASK_TYPE_LABELS, usePortal } from '../lib';
import { PortalStatusBadge } from './primitives';

/** URL-synced drawer state: `?task=<id>` opens the task anywhere in the portal. */
export function usePortalTaskDrawer() {
  const [sp, setSp] = useSearchParams();
  const id = sp.get('task');
  return {
    id,
    open: (taskId: string) =>
      setSp((p) => {
        p.set('task', taskId);
        return p;
      }),
    close: () =>
      setSp((p) => {
        p.delete('task');
        return p;
      }),
  };
}

export function PortalTaskDrawer() {
  const { id, close } = usePortalTaskDrawer();
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && close()}>
      <SheetContent size="lg" aria-describedby={undefined}>
        {id && <TaskPanel id={id} />}
      </SheetContent>
    </Sheet>
  );
}

function TaskPanel({ id }: { id: string }) {
  const q = usePortalTask(id);
  if (q.isLoading) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading</SheetTitle>
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-2 h-6 w-3/4" />
        </SheetHeader>
        <SheetBody className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-16 w-full" />
        </SheetBody>
      </>
    );
  }
  if (q.error || !q.data) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Item unavailable</SheetTitle>
        </SheetHeader>
        <SheetBody>
          {isApiError(q.error) && q.error.status === 404 ? (
            <EmptyState title="This item isn’t available" description="It may have been completed and archived, or it’s no longer shared with you." compact />
          ) : (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
          )}
        </SheetBody>
      </>
    );
  }
  return <TaskDetail task={q.data} />;
}

function TaskDetail({ task }: { task: PortalTaskDetailDto }) {
  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-mono">{task.key}</span>
          <span aria-hidden>·</span>
          <span>{task.projectName}</span>
        </div>
        <SheetTitle className="text-lg">{task.title}</SheetTitle>
        <SheetDescription className="sr-only">Status and discussion</SheetDescription>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <PortalStatusBadge status={task.status} />
          <Badge variant="outline">{TASK_TYPE_LABELS[task.type]}</Badge>
          {task.priority && task.isRequest && <Badge variant={task.priority === 'HIGHEST' || task.priority === 'HIGH' ? 'warning' : 'neutral'}>{PORTAL_PRIORITY_LABELS[task.priority]} priority</Badge>}
        </div>
      </SheetHeader>
      <SheetBody className="space-y-6">
        <dl className="grid grid-cols-2 gap-4 rounded-xl border bg-subtle p-4 text-sm sm:grid-cols-3">
          <Meta icon={CalendarDays} label={task.status === 'DONE' ? 'Completed' : 'Due'}>
            {task.status === 'DONE' && task.completedAt ? formatDate(task.completedAt) : task.dueDate ? formatDate(task.dueDate) : 'Not scheduled'}
          </Meta>
          <Meta icon={UserRound} label="Handled by">
            {task.assigneeName ?? 'Our team'}
          </Meta>
          {task.requestedBy && (
            <Meta icon={LifeBuoy} label="Requested by">
              {task.requestedBy.isMe ? 'You' : task.requestedBy.name}
            </Meta>
          )}
        </dl>
        {task.description && (
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Your request</h3>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{task.description}</p>
          </section>
        )}
        <Discussion task={task} />
      </SheetBody>
    </>
  );
}

function Meta({ icon: Icon, label, children }: { icon: ComponentType<{ className?: string }>; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </dt>
      <dd className="truncate font-medium">{children}</dd>
    </div>
  );
}

function Discussion({ task }: { task: PortalTaskDetailDto }) {
  const me = usePortal();
  const add = useAddPortalComment(task.id);
  const [body, setBody] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const seen = useRef(task.comments.length);
  const count = task.comments.length;

  // Bring new messages into view (not on first open, so the task details stay visible).
  useEffect(() => {
    if (count > seen.current) endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    seen.current = count;
  }, [count]);

  const submit = () => {
    const text = body.trim();
    if (!text || add.isPending) return;
    add.mutate(text, {
      onSuccess: () => setBody(''),
      onError: (e) => toast.error('Couldn’t send your message', { description: apiErrorMessage(e) }),
    });
  };

  return (
    <section className="space-y-4" aria-labelledby="portal-discussion">
      <div className="flex items-center justify-between">
        <h3 id="portal-discussion" className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <MessageSquare className="size-3.5" /> Discussion
        </h3>
        {count > 0 && <span className="text-xs text-muted-foreground">{count === 1 ? '1 message' : `${count} messages`}</span>}
      </div>
      {count === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No messages yet. Ask a question or share feedback — the {me.company.name} team will reply here.
        </p>
      ) : (
        <ol className="space-y-4">
          {task.comments.map((c) => (
            <CommentBubble key={c.id} comment={c} companyName={me.company.name} />
          ))}
        </ol>
      )}
      <div ref={endRef} />
      <div className="space-y-2 rounded-xl border bg-card p-3 shadow-xs focus-within:ring-2 focus-within:ring-ring/40">
        <Textarea
          rows={3}
          value={body}
          maxLength={5000}
          aria-label="Write a message"
          placeholder={`Message the ${me.company.name} team…`}
          className="resize-none border-0 p-0 shadow-none focus-visible:ring-0"
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="hidden text-xs text-muted-foreground sm:inline">
            <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd> to send
          </span>
          <Button size="sm" className="ml-auto" onClick={submit} loading={add.isPending} disabled={!body.trim()}>
            {!add.isPending && <Send />} Send
          </Button>
        </div>
      </div>
    </section>
  );
}

function CommentBubble({ comment, companyName }: { comment: PortalCommentDto; companyName: string }) {
  const team = comment.author?.kind === 'TEAM';
  const name = comment.isMine ? 'You' : (comment.author?.name ?? 'Former user');
  return (
    <li className={cn('flex gap-3', comment.isMine && 'flex-row-reverse')}>
      <Avatar name={comment.author?.name ?? '?'} size="sm" className="mt-0.5" />
      <div className={cn('min-w-0 max-w-[85%] space-y-1', comment.isMine && 'items-end text-right')}>
        <div className={cn('flex flex-wrap items-baseline gap-x-2 text-xs', comment.isMine && 'justify-end')}>
          <span className="font-medium text-foreground">{name}</span>
          {team && <span className="text-muted-foreground">{companyName}</span>}
          <time dateTime={comment.createdAt} title={formatDateTime(comment.createdAt)} className="text-muted-foreground">
            {formatRelative(comment.createdAt)}
          </time>
        </div>
        <div
          className={cn(
            'inline-block whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-left text-sm leading-relaxed',
            comment.isMine ? 'rounded-tr-sm bg-primary text-primary-foreground' : team ? 'rounded-tl-sm bg-muted' : 'rounded-tl-sm border bg-card',
          )}
        >
          {comment.body}
        </div>
      </div>
    </li>
  );
}
