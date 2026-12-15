import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ChevronLeft, Ellipsis, Link as LinkIcon, MessageSquareQuote, Pencil, Trash } from 'lucide-react';
import { toast } from 'sonner';
import { IDEA_QUOTE_MAX, type IdeaAnchorInput } from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useMediaQuery } from '@/lib/hooks';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { anchorFor, locateAnchor, offsetAtPoint, rangeFromSpan, spanFromRange, trimSpan, type TextSpan } from './anchors';
import { useDeleteIdea, useIdea, useIdeaComments } from './api';
import { Discussion, splitComments, TextThreads } from './components/Comments';
import { GroupBadge } from './components/GroupBadge';
import { MarkdownView } from './components/MarkdownView';

type Anchor = Required<IdeaAnchorInput>;

interface Located {
  /** Where each thread's passage is in the rendered text (missing when it was edited away). */
  spans: Map<string, TextSpan>;
  ranges: Map<string, Range>;
  draft: Range | null;
}

const NOTHING_LOCATED: Located = { spans: new Map(), ranges: new Map(), draft: null };

/** Selected text that can be commented on, and where to show the button (relative to the idea card). */
interface Selected {
  anchor: Anchor;
  top: number;
  left: number;
}

const supportsHighlights = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';

function rangeOf(root: HTMLElement | null, anchor: IdeaAnchorInput | null | undefined) {
  if (!root || !anchor) return null;
  const span = locateAnchor(root.textContent ?? '', { prefix: '', suffix: '', ...anchor });
  return span && rangeFromSpan(root, span);
}

/** Scrolls the window so a passage of the idea is comfortably in view; true when it had to scroll. */
function revealRange(range: Range): boolean {
  const rect = range.getBoundingClientRect();
  if (rect.top >= 72 && rect.bottom <= window.innerHeight - 24) return false;
  window.scrollTo({ top: window.scrollY + rect.top - window.innerHeight / 3, behavior: 'smooth' });
  return true;
}

/** Runs `fn` once a smooth window scroll has settled, so a second scroll doesn't cut it short. */
function afterWindowScroll(fn: () => void) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    window.removeEventListener('scrollend', run);
    fn();
  };
  window.addEventListener('scrollend', run);
  window.setTimeout(run, 800);
}

/** Scrolls an element into view once it is rendered (cards can appear a frame or two later). */
function revealCard(id: string, block: ScrollLogicalPosition = 'nearest', tries = 10) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView?.({ block, behavior: 'smooth' });
  else if (tries > 0) requestAnimationFrame(() => revealCard(id, block, tries - 1));
}

export default function IdeaDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { can } = useAuth();
  const canContribute = can('ideas.contribute');
  const query = useIdea(id, { poll: true });
  const commentsQuery = useIdeaComments(id);
  const remove = useDeleteIdea();
  const idea = query.data;
  const body = idea?.body;
  useBreadcrumb(idea?.title ?? null);

  const { threads, discussion } = useMemo(() => splitComments(commentsQuery.data ?? []), [commentsQuery.data]);
  const openIds = useMemo(() => threads.filter((t) => !t.root.resolvedAt).map((t) => t.root.id), [threads]);
  // Side by side from xl; below that the text comments sit under the idea.
  const wide = useMediaQuery('(min-width: 1280px)');

  const cardRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [draft, setDraft] = useState<{ anchor: Anchor } | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [located, setLocated] = useState<Located>(NOTHING_LOCATED);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Selecting text in the idea offers a "Comment" button next to it.
  useEffect(() => {
    if (!canContribute) return;
    let timer: number | undefined;
    const read = () => {
      const root = bodyRef.current;
      const card = cardRef.current;
      const selection = window.getSelection();
      const raw = root && selection && !selection.isCollapsed && selection.rangeCount ? spanFromRange(root, selection.getRangeAt(0)) : null;
      const text = root?.textContent ?? '';
      const span = raw && trimSpan(text, raw);
      const range = root && span && rangeFromSpan(root, span);
      if (!card || !span || !range) {
        setSelected(null);
        return;
      }
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      const end = rects[rects.length - 1] ?? range.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      setSelected({
        anchor: anchorFor(text, span),
        top: end.bottom - box.top + 8,
        left: Math.min(Math.max(end.right - box.left, 64), box.width - 64),
      });
    };
    const onChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 120);
    };
    document.addEventListener('selectionchange', onChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onChange);
    };
  }, [canContribute]);

  // Find each thread's passage in the rendered text (again after edits).
  useLayoutEffect(() => {
    const root = bodyRef.current;
    if (!root) {
      setLocated(NOTHING_LOCATED);
      return;
    }
    const text = root.textContent ?? '';
    const spans = new Map<string, TextSpan>();
    const ranges = new Map<string, Range>();
    for (const { root: comment } of threads) {
      const span = comment.anchor && locateAnchor(text, comment.anchor);
      const range = span && rangeFromSpan(root, span);
      if (span && range) {
        spans.set(comment.id, span);
        ranges.set(comment.id, range);
      }
    }
    setLocated({ spans, ranges, draft: rangeOf(root, draft?.anchor) });
  }, [body, threads, draft]);

  // Highlight the passages people commented on, like Word does.
  useEffect(() => {
    if (!supportsHighlights()) return;
    const ranges = (ids: (string | null)[]) => ids.flatMap((i) => (i && located.ranges.get(i)) || []);
    const focus = new Highlight(...ranges([activeId, hoverId]), ...(located.draft ? [located.draft] : []));
    focus.priority = 1;
    CSS.highlights.set('idea-thread', new Highlight(...ranges(openIds)));
    CSS.highlights.set('idea-thread-active', focus);
    return () => {
      CSS.highlights.delete('idea-thread');
      CSS.highlights.delete('idea-thread-active');
    };
  }, [located, openIds, activeId, hoverId]);

  // Links from notifications: ?thread=<first comment> or ?comment=<comment>.
  const target = searchParams.get('thread') ?? searchParams.get('comment');
  const handledTarget = useRef<string | null>(null);
  useEffect(() => {
    if (!target || handledTarget.current === target || !commentsQuery.data || !body) return;
    handledTarget.current = target;
    const comment = commentsQuery.data.find((c) => c.id === target);
    if (!comment) {
      toast.info('That comment has since been deleted');
      return;
    }
    const thread = threads.find((t) => t.root.id === (comment.parentId ?? comment.id) && t.root.anchor);
    if (thread) {
      setActiveId(thread.root.id);
      const range = rangeOf(bodyRef.current, thread.root.anchor);
      const showCard = () => revealCard(`thread-${thread.root.id}`, wide ? 'nearest' : 'center');
      if (wide && range && revealRange(range)) afterWindowScroll(showCard);
      else showCard();
    } else {
      setFocusId(comment.id);
      revealCard(`comment-${comment.id}`, 'center');
    }
  }, [target, commentsQuery.data, body, threads, wide]);

  const activate = useCallback(
    (threadId: string) => {
      setActiveId(threadId);
      const range = located.ranges.get(threadId);
      if (wide && range) revealRange(range);
    },
    [located, wide],
  );

  const onDraftDone = useCallback((postedId: string | null) => {
    setDraft(null);
    if (postedId) setActiveId(postedId);
  }, []);

  /** Clicking a highlighted passage opens its thread (the shortest one when passages overlap). */
  const onBodyClick = (e: MouseEvent<HTMLDivElement>) => {
    const root = bodyRef.current;
    if (!root || window.getSelection()?.isCollapsed === false) return;
    const offset = offsetAtPoint(root, e.clientX, e.clientY);
    let hit: string | null = null;
    let size = Infinity;
    if (offset !== null) {
      for (const threadId of activeId && !openIds.includes(activeId) ? [...openIds, activeId] : openIds) {
        const span = located.spans.get(threadId);
        if (span && offset >= span.start && offset <= span.end && span.end - span.start < size) {
          hit = threadId;
          size = span.end - span.start;
        }
      }
    }
    setActiveId(hit);
    if (hit) revealCard(`thread-${hit}`);
  };

  const startComment = () => {
    if (!selected) return;
    if (selected.anchor.quote.length > IDEA_QUOTE_MAX) {
      toast.error('Select a shorter passage', { description: `A comment can quote up to ${IDEA_QUOTE_MAX.toLocaleString()} characters.` });
      return;
    }
    setDraft({ anchor: selected.anchor });
    setActiveId(null);
    setSelected(null);
    window.getSelection()?.removeAllRanges();
    revealCard('thread-draft');
  };

  if (query.isLoading) return <DetailSkeleton />;
  if (query.isError || !idea) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="flex flex-col items-center">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        {missing && (
          <Button variant="outline" size="sm" asChild>
            <Link to="/ideas">Back to ideas</Link>
          </Button>
        )}
      </div>
    );
  }

  const author = idea.author?.name ?? 'Former member';
  const edited = new Date(idea.updatedAt).getTime() - new Date(idea.createdAt).getTime() > 60_000;
  const editedBy = idea.updatedBy && idea.updatedBy.membershipId !== idea.author?.membershipId ? ` by ${idea.updatedBy.name}` : '';
  const copyLink = () =>
    navigator.clipboard.writeText(`${window.location.origin}/ideas/${idea.id}`).then(
      () => toast.success('Link copied'),
      () => toast.error("Couldn't copy the link"),
    );

  return (
    <>
      <header className="mb-6 flex items-start gap-2 sm:gap-3">
        <Button variant="ghost" size="icon-sm" asChild aria-label="Back to ideas" className="mt-1 shrink-0">
          <Link to="/ideas">
            <ChevronLeft className="size-4" />
          </Link>
        </Button>
        <div className="min-w-0 flex-1 space-y-2">
          {idea.group && (
            <Link to={`/ideas?group=${idea.group.id}`} className="inline-flex max-w-full rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <GroupBadge group={idea.group} className="transition-colors hover:bg-accent" />
            </Link>
          )}
          <h1 className="break-words font-display text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-[28px]">{idea.title}</h1>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span className="flex items-center gap-2">
              <Avatar name={author} src={idea.author?.avatarUrl} seed={idea.author?.userId} size="xs" />
              <span className="font-medium text-foreground">{author}</span>
            </span>
            <span className="flex items-center gap-2">
              <span aria-hidden>·</span>
              <time dateTime={idea.createdAt} title={formatDateTime(idea.createdAt)}>
                shared {formatRelative(idea.createdAt)}
              </time>
            </span>
            {edited && (
              <span className="flex items-center gap-2">
                <span aria-hidden>·</span>
                <time dateTime={idea.updatedAt} title={formatDateTime(idea.updatedAt)}>
                  edited {formatRelative(idea.updatedAt)}
                  {editedBy}
                </time>
              </span>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {idea.canEdit && (
            <Button variant="outline" asChild>
              <Link to={`/ideas/${idea.id}/edit`} aria-label="Edit idea">
                <Pencil /> <span className="hidden sm:inline">Edit</span>
              </Link>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label="More actions">
                <Ellipsis className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void copyLink()}>
                <LinkIcon /> Copy link
              </DropdownMenuItem>
              {idea.canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem destructive onSelect={() => setConfirmDelete(true)}>
                    <Trash /> Delete idea
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
        <div ref={cardRef} className="relative min-w-0 rounded-xl border bg-card px-5 py-6 text-card-foreground shadow-xs sm:px-8 sm:py-7 xl:col-start-1 xl:row-start-1">
          {idea.body.trim() ? (
            <div onClick={onBodyClick}>
              <MarkdownView ref={bodyRef} source={idea.body} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Nothing written yet.
              {idea.canEdit && (
                <>
                  {' '}
                  <Link to={`/ideas/${idea.id}/edit`} className="font-medium text-primary hover:underline">
                    Add the details
                  </Link>
                </>
              )}
            </p>
          )}
          {selected && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={startComment}
              style={{ top: selected.top, left: selected.left }}
              className="absolute z-20 inline-flex -translate-x-1/2 animate-scale-in items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground shadow-lg outline-none transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <MessageSquareQuote className="size-3.5" /> Comment
            </button>
          )}
        </div>

        <div className="min-w-0 xl:sticky xl:top-20 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:-m-1 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:p-1">
          {commentsQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-28 rounded-xl" />
            </div>
          ) : (
            !commentsQuery.isError && (
              <TextThreads
                ideaId={idea.id}
                threads={threads}
                located={located.spans}
                activeId={activeId}
                onActivate={activate}
                onHover={setHoverId}
                draft={draft}
                onDraftDone={onDraftDone}
                canContribute={canContribute}
              />
            )
          )}
        </div>

        <div className="min-w-0 xl:col-start-1 xl:row-start-2">
          {commentsQuery.isLoading ? (
            <Skeleton className="h-44 rounded-xl" />
          ) : commentsQuery.isError ? (
            <Card>
              <ErrorState error={commentsQuery.error} onRetry={() => void commentsQuery.refetch()} title="Couldn't load the comments" compact />
            </Card>
          ) : (
            <Discussion ideaId={idea.id} threads={discussion} canContribute={canContribute} focusId={focusId} />
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        destructive
        title="Delete this idea?"
        description="Its comments and images are deleted with it. This can't be undone."
        confirmLabel="Delete idea"
        onConfirm={() =>
          remove.mutateAsync(idea.id).then(
            () => {
              toast.success('Idea deleted');
              navigate('/ideas', { replace: true });
            },
            (e) => {
              toast.error("Couldn't delete the idea", { description: apiErrorMessage(e) });
              throw e;
            },
          )
        }
      />
    </>
  );
}

function DetailSkeleton() {
  return (
    <div aria-busy className="space-y-6">
      <div className="space-y-3 pl-10">
        <Skeleton className="h-5 w-28 rounded-full" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-60" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-96 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    </div>
  );
}
