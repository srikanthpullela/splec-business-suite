import { useEffect, useMemo, useState } from 'react';
import { Check, Ellipsis, MessagesSquare, Pencil, RotateCcw, Send, TextQuote, Trash, TriangleExclamationPoint } from 'lucide-react';
import { toast } from 'sonner';
import type { IdeaAnchorInput, IdeaCommentDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import { useAddIdeaComment, useDeleteIdeaComment, useResolveIdeaThread, useUpdateIdeaComment } from '../api';
import { MarkdownEditor } from './MarkdownEditor';
import { MarkdownView } from './MarkdownView';

export interface IdeaThread {
  root: IdeaCommentDto;
  replies: IdeaCommentDto[];
}

/** Threads on passages of the text, and the general discussion (roots with their replies). */
export function splitComments(comments: IdeaCommentDto[]) {
  const replies = new Map<string, IdeaCommentDto[]>();
  for (const c of comments) if (c.parentId) replies.set(c.parentId, [...(replies.get(c.parentId) ?? []), c]);
  const threads: IdeaThread[] = [];
  const discussion: IdeaThread[] = [];
  for (const c of comments) {
    if (c.parentId) continue;
    (c.anchor ? threads : discussion).push({ root: c, replies: replies.get(c.id) ?? [] });
  }
  return { threads, discussion };
}

const quoteText = (quote: string) => `“${quote.replace(/\s+/g, ' ').trim()}”`;

function useMe() {
  const { session } = useAuth();
  return { name: session ? `${session.user.firstName} ${session.user.lastName}`.trim() : null, avatarUrl: session?.user.avatarUrl ?? null };
}

// ───────────────────────────── One comment ─────────────────────────────

function CommentView({ ideaId, comment, reply, highlighted }: { ideaId: string; comment: IdeaCommentDto; reply?: boolean; highlighted?: boolean }) {
  const update = useUpdateIdeaComment(ideaId);
  const remove = useDeleteIdeaComment(ideaId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [uploading, setUploading] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const author = comment.author?.name ?? 'Former member';
  const startsThread = !!comment.anchor;

  const save = () => {
    const body = draft.trim();
    if (!body || uploading) return;
    update.mutate(
      { id: comment.id, body },
      { onSuccess: () => setEditing(false), onError: (e) => toast.error("Couldn't update the comment", { description: apiErrorMessage(e) }) },
    );
  };

  return (
    <article id={`comment-${comment.id}`} className={cn('flex scroll-mt-24 gap-2.5 rounded-lg transition-colors', highlighted && '-mx-2 bg-primary-soft px-2 py-1.5')}>
      <Avatar name={author} src={comment.author?.avatarUrl} seed={comment.author?.userId} size={reply ? 'xs' : 'sm'} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <header className="flex items-center gap-2 text-sm">
          <span className="truncate font-medium">{author}</span>
          <time dateTime={comment.createdAt} title={formatDateTime(comment.createdAt)} className="shrink-0 text-xs text-muted-foreground">
            {formatRelative(comment.createdAt)}
            {comment.editedAt && ' · edited'}
          </time>
          {(comment.isMine || comment.canDelete) && !editing && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="ml-auto size-6" aria-label="Comment actions" onClick={(e) => e.stopPropagation()}>
                  <Ellipsis className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {comment.isMine && (
                  <DropdownMenuItem onSelect={() => (setDraft(comment.body), setEditing(true))}>
                    <Pencil /> Edit
                  </DropdownMenuItem>
                )}
                {comment.canDelete && (
                  <DropdownMenuItem destructive onSelect={() => setConfirm(true)}>
                    <Trash /> Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </header>
        {editing ? (
          <div className="mt-1.5 space-y-2" onClick={(e) => e.stopPropagation()}>
            <MarkdownEditor compact autoFocus value={draft} onChange={setDraft} onSubmit={save} onUploadingChange={setUploading} aria-label="Edit comment" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={save} loading={update.isPending} disabled={!draft.trim() || uploading}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <MarkdownView source={comment.body} compact className="mt-0.5" />
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        title={startsThread ? 'Delete this comment thread?' : 'Delete comment?'}
        description={startsThread ? 'The replies in the thread are deleted too.' : undefined}
        confirmLabel="Delete"
        onConfirm={() => remove.mutateAsync(comment.id).catch((e) => toast.error("Couldn't delete the comment", { description: apiErrorMessage(e) }))}
      />
    </article>
  );
}

// ───────────────────────────── Discussion below the idea ─────────────────────────────

export function Discussion({ ideaId, threads, canContribute, focusId }: { ideaId: string; threads: IdeaThread[]; canContribute: boolean; focusId: string | null }) {
  const add = useAddIdeaComment(ideaId);
  const me = useMe();
  const [body, setBody] = useState('');
  const [uploading, setUploading] = useState(false);
  const count = threads.reduce((n, t) => n + 1 + t.replies.length, 0);

  const submit = () => {
    const text = body.trim();
    if (!text || uploading || add.isPending) return;
    add.mutate({ body: text }, { onSuccess: () => setBody(''), onError: (e) => toast.error("Couldn't post the comment", { description: apiErrorMessage(e) }) });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessagesSquare className="size-4 text-muted-foreground" /> Discussion
          {count > 0 && <span className="text-sm font-normal tabular-nums text-muted-foreground">{count}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {threads.length === 0 ? (
          <p className="text-sm text-muted-foreground">No comments yet. Share your view, ask a question or record a decision.</p>
        ) : (
          <ul className="space-y-5">
            {threads.map((t) => (
              <li key={t.root.id} className="space-y-3">
                <CommentView ideaId={ideaId} comment={t.root} highlighted={focusId === t.root.id} />
                {t.replies.map((r) => (
                  <div key={r.id} className="ml-9">
                    <CommentView ideaId={ideaId} comment={r} reply highlighted={focusId === r.id} />
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
        {canContribute && (
          <div className="flex gap-2.5 border-t pt-4">
            <Avatar name={me.name} src={me.avatarUrl} size="sm" className="mt-1" />
            <div className="min-w-0 flex-1 space-y-2">
              <MarkdownEditor
                compact
                value={body}
                onChange={setBody}
                onSubmit={submit}
                onUploadingChange={setUploading}
                placeholder="Add to the discussion…"
                aria-label="Add a comment"
              />
              <div className="flex justify-end">
                <Button size="sm" onClick={submit} loading={add.isPending} disabled={!body.trim() || uploading}>
                  <Send /> Comment
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ───────────────────────────── Comments on the text (side panel) ─────────────────────────────

export interface TextThreadsProps {
  ideaId: string;
  threads: IdeaThread[];
  /** Where each thread's passage is in the text; threads whose passage was edited away are missing. */
  located: ReadonlyMap<string, { start: number }>;
  activeId: string | null;
  onActivate: (id: string) => void;
  onHover: (id: string | null) => void;
  draft: { anchor: Required<IdeaAnchorInput> } | null;
  onDraftDone: (postedId: string | null) => void;
  canContribute: boolean;
}

export function TextThreads({ ideaId, threads, located, activeId, onActivate, onHover, draft, onDraftDone, canContribute }: TextThreadsProps) {
  // In the order of their passages in the text, like Word; threads whose passage is gone come last.
  const ordered = useMemo(() => {
    const at = (t: IdeaThread) => located.get(t.root.id)?.start ?? Infinity;
    return [...threads].sort((a, b) => at(a) - at(b) || a.root.createdAt.localeCompare(b.root.createdAt));
  }, [threads, located]);
  const open = useMemo(() => ordered.filter((t) => !t.root.resolvedAt), [ordered]);
  const resolved = useMemo(() => ordered.filter((t) => t.root.resolvedAt), [ordered]);
  const [showResolved, setShowResolved] = useState(false);
  useEffect(() => {
    if (activeId && resolved.some((t) => t.root.id === activeId)) setShowResolved(true);
  }, [activeId, resolved]);

  return (
    <section aria-labelledby="text-threads-title" className="space-y-3">
      <h2 id="text-threads-title" className="flex items-center gap-2 font-display text-[15px] font-semibold">
        <TextQuote className="size-4 text-muted-foreground" /> Comments on the text
        {open.length > 0 && <span className="text-sm font-normal tabular-nums text-muted-foreground">{open.length}</span>}
      </h2>
      {draft && <DraftCard ideaId={ideaId} anchor={draft.anchor} onDone={onDraftDone} />}
      {open.length === 0 && !draft && (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {canContribute
            ? 'Select any text in the idea to ask a question or comment on it — like comments in Word. Everyone with access sees them here.'
            : 'No comments on the text yet.'}
        </p>
      )}
      {open.map((t) => (
        <ThreadCard
          key={t.root.id}
          ideaId={ideaId}
          thread={t}
          missing={!located.has(t.root.id)}
          active={activeId === t.root.id}
          onActivate={onActivate}
          onHover={onHover}
          canContribute={canContribute}
        />
      ))}
      {resolved.length > 0 && (
        <button type="button" className="text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setShowResolved((s) => !s)}>
          {showResolved ? 'Hide' : 'Show'} resolved ({resolved.length})
        </button>
      )}
      {showResolved &&
        resolved.map((t) => (
          <ThreadCard key={t.root.id} ideaId={ideaId} thread={t} missing={false} active={activeId === t.root.id} onActivate={onActivate} onHover={onHover} canContribute={canContribute} />
        ))}
    </section>
  );
}

function DraftCard({ ideaId, anchor, onDone }: { ideaId: string; anchor: Required<IdeaAnchorInput>; onDone: (postedId: string | null) => void }) {
  const add = useAddIdeaComment(ideaId);
  const [body, setBody] = useState('');
  const [uploading, setUploading] = useState(false);
  const post = () => {
    const text = body.trim();
    if (!text || uploading || add.isPending) return;
    add.mutate(
      { body: text, anchor },
      { onSuccess: (c) => onDone(c.id), onError: (e) => toast.error("Couldn't post the comment", { description: apiErrorMessage(e) }) },
    );
  };
  return (
    <div id="thread-draft" className="scroll-mt-24 space-y-2 rounded-xl border border-warning/60 bg-card p-3 shadow-sm ring-2 ring-warning/15">
      <blockquote className="line-clamp-4 border-l-2 border-warning/70 pl-2 text-xs italic text-muted-foreground">{quoteText(anchor.quote)}</blockquote>
      <MarkdownEditor
        compact
        autoFocus
        value={body}
        onChange={setBody}
        onSubmit={post}
        onUploadingChange={setUploading}
        placeholder="Ask a question or comment on this text…"
        aria-label="Comment on the selected text"
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
        <Button size="sm" onClick={post} loading={add.isPending} disabled={!body.trim() || uploading}>
          Comment
        </Button>
      </div>
    </div>
  );
}

function ThreadCard({
  ideaId,
  thread,
  missing,
  active,
  onActivate,
  onHover,
  canContribute,
}: {
  ideaId: string;
  thread: IdeaThread;
  missing: boolean;
  active: boolean;
  onActivate: (id: string) => void;
  onHover: (id: string | null) => void;
  canContribute: boolean;
}) {
  const resolve = useResolveIdeaThread(ideaId);
  const add = useAddIdeaComment(ideaId);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState('');
  const [uploading, setUploading] = useState(false);
  const { root } = thread;
  const resolved = !!root.resolvedAt;

  const toggle = () =>
    resolve.mutate(
      { id: root.id, resolved: !resolved },
      { onError: (e) => toast.error(resolved ? "Couldn't reopen the thread" : "Couldn't resolve the thread", { description: apiErrorMessage(e) }) },
    );
  const send = () => {
    const text = reply.trim();
    if (!text || uploading || add.isPending) return;
    add.mutate(
      { body: text, parentId: root.id },
      {
        onSuccess: () => (setReply(''), setReplying(false)),
        onError: (e) => toast.error("Couldn't post the reply", { description: apiErrorMessage(e) }),
      },
    );
  };

  return (
    <div
      id={`thread-${root.id}`}
      onMouseEnter={() => onHover(root.id)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onActivate(root.id)}
      className={cn(
        'scroll-mt-24 rounded-xl border bg-card p-3 shadow-xs transition-[border-color,box-shadow]',
        active && 'border-warning/60 ring-2 ring-warning/15',
        resolved && 'bg-subtle',
      )}
    >
      <div className="flex items-start gap-2">
        <blockquote className="line-clamp-3 min-w-0 flex-1 border-l-2 border-warning/70 pl-2 text-xs italic text-muted-foreground">{quoteText(root.anchor!.quote)}</blockquote>
        {canContribute && (
          <Tooltip content={resolved ? 'Reopen' : 'Resolve'}>
            <Button
              size="icon-sm"
              variant="ghost"
              className="size-7 shrink-0"
              aria-label={resolved ? 'Reopen thread' : 'Resolve thread'}
              loading={resolve.isPending}
              onClick={(e) => (e.stopPropagation(), toggle())}
            >
              {!resolve.isPending && (resolved ? <RotateCcw /> : <Check />)}
            </Button>
          </Tooltip>
        )}
      </div>
      {missing && (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-warning">
          <TriangleExclamationPoint className="size-3.5 shrink-0" /> The quoted text was changed or removed.
        </p>
      )}
      {resolved && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Resolved{root.resolvedBy ? ` by ${root.resolvedBy.name}` : ''} {formatRelative(root.resolvedAt)}
        </p>
      )}
      <div className="mt-3 space-y-3">
        <CommentView ideaId={ideaId} comment={root} />
        {thread.replies.map((r) => (
          <CommentView key={r.id} ideaId={ideaId} comment={r} reply />
        ))}
      </div>
      {canContribute &&
        !resolved &&
        (replying ? (
          <div className="mt-3 space-y-2" onClick={(e) => e.stopPropagation()}>
            <MarkdownEditor compact autoFocus value={reply} onChange={setReply} onSubmit={send} onUploadingChange={setUploading} placeholder="Reply…" aria-label="Reply" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => (setReplying(false), setReply(''))}>
                Cancel
              </Button>
              <Button size="sm" onClick={send} loading={add.isPending} disabled={!reply.trim() || uploading}>
                Reply
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="mt-3 w-full rounded-md border border-input px-2.5 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent"
            onClick={(e) => (e.stopPropagation(), setReplying(true))}
          >
            Reply…
          </button>
        ))}
    </div>
  );
}
