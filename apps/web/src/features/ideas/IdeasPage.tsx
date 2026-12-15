import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Ellipsis, FolderPlus, Inbox, Lightbulb, MessageSquare, Pencil, Plus, Search, TextQuote, Trash } from 'lucide-react';
import { toast } from 'sonner';
import type { IdeaGroupDto, IdeaSummaryDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Pagination } from '@/components/ui/data-table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { cn, formatDateTime, formatRelative, pluralize } from '@/lib/utils';
import { useDeleteIdeaGroup, useIdeaGroups, useIdeas } from './api';
import { GroupBadge, GroupDot } from './components/GroupBadge';
import { GroupDialog } from './components/GroupDialog';

const SORTS = [
  { value: '', label: 'Recent activity' },
  { value: '-createdAt', label: 'Newest first' },
  { value: 'title', label: 'Title A–Z' },
];

export default function IdeasPage() {
  const { can } = useAuth();
  const canContribute = can('ideas.contribute');
  const { params, setPage, setSearch, setSort, filter, setFilter } = useListParams({ pageSize: 24 });
  const groupId = filter('group');
  const groups = useIdeaGroups();
  const [search, setSearchText] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((debounced || undefined) !== params.q) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const list = useIdeas({ page: params.page, pageSize: params.pageSize, q: params.q, sort: params.sort, groupId });

  const [editing, setEditing] = useState<IdeaGroupDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<IdeaGroupDto | null>(null);
  const removeGroup = useDeleteIdeaGroup();

  const selected = groups.data?.groups.find((g) => g.id === groupId);
  const newIdeaLink = selected ? `/ideas/new?group=${selected.id}` : '/ideas/new';
  const items = list.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Ideas"
        description="Write up ideas for the other directors, ask questions on any line of them, and decide together."
        actions={
          canContribute && (
            <Button asChild>
              <Link to={newIdeaLink}>
                <Plus /> New idea
              </Link>
            </Button>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Idea groups" className="space-y-1 lg:sticky lg:top-20 lg:self-start">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Groups</p>
          {groups.isLoading ? (
            <div className="space-y-1.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </div>
          ) : groups.error ? (
            <ErrorState error={groups.error} onRetry={() => void groups.refetch()} compact />
          ) : (
            <>
              <GroupLink label="All ideas" count={groups.data?.totalIdeas ?? 0} active={!groupId} onClick={() => setFilter('group', undefined)} icon={<Lightbulb className="size-4" />} />
              {groups.data?.groups.map((g) => (
                <GroupLink
                  key={g.id}
                  label={g.name}
                  title={g.description ?? undefined}
                  count={g.ideaCount}
                  active={groupId === g.id}
                  onClick={() => setFilter('group', g.id)}
                  icon={<GroupDot color={g.color} />}
                  menu={
                    g.canEdit && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" className="size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" aria-label={`Actions for ${g.name}`}>
                            <Ellipsis className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setEditing(g)}>
                            <Pencil /> Rename
                          </DropdownMenuItem>
                          <DropdownMenuItem destructive onSelect={() => setDeleting(g)}>
                            <Trash /> Delete group
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )
                  }
                />
              ))}
              {(groups.data?.ungroupedIdeas ?? 0) > 0 && (groups.data?.groups.length ?? 0) > 0 && (
                <GroupLink label="No group" count={groups.data!.ungroupedIdeas} active={groupId === 'none'} onClick={() => setFilter('group', 'none')} icon={<Inbox className="size-4" />} />
              )}
              {canContribute && (
                <Button variant="ghost" size="sm" className="mt-1 w-full justify-start text-muted-foreground" onClick={() => setEditing('new')}>
                  <FolderPlus /> New group
                </Button>
              )}
            </>
          )}
        </nav>

        <div className="min-w-0 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search ideas…"
              aria-label="Search ideas"
              leading={<Search />}
              className="sm:max-w-sm"
            />
            <Select aria-label="Sort ideas" value={params.sort ?? ''} onChange={(e) => setSort(e.target.value || undefined)} options={SORTS} className="sm:ml-auto sm:w-48" />
          </div>
          {selected?.description && <p className="text-sm text-muted-foreground">{selected.description}</p>}

          {list.isLoading ? (
            <div className="grid gap-3 md:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-40 rounded-xl" />
              ))}
            </div>
          ) : list.error ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Lightbulb}
              title={params.q ? 'No ideas match' : groupId === 'none' ? 'No ideas without a group' : groupId ? `No ideas in ${selected?.name ?? 'this group'} yet` : 'No ideas yet'}
              description={
                params.q
                  ? 'Try another search or group.'
                  : groupId
                    ? 'Write the first one here, or move an idea into this group from its editor.'
                    : 'Write up an idea for the other directors. They can ask questions on any line of it and discuss it below.'
              }
              action={
                canContribute &&
                !params.q && (
                  <Button asChild>
                    <Link to={newIdeaLink}>
                      <Plus /> Write an idea
                    </Link>
                  </Button>
                )
              }
            />
          ) : (
            <>
              <ul className="grid gap-3 md:grid-cols-2">
                {items.map((idea) => (
                  <li key={idea.id}>
                    <IdeaCard idea={idea} showGroup={!groupId} />
                  </li>
                ))}
              </ul>
              {(list.data?.total ?? 0) > params.pageSize && (
                <Card className="overflow-hidden">
                  <Pagination page={params.page} pageSize={params.pageSize} total={list.data!.total} onPageChange={setPage} disabled={list.isFetching} />
                </Card>
              )}
            </>
          )}
        </div>
      </div>

      <GroupDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        group={editing === 'new' ? null : editing}
        onSaved={(g) => editing === 'new' && setFilter('group', g.id)}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        destructive
        title={`Delete the group “${deleting?.name ?? ''}”?`}
        description={
          deleting?.ideaCount
            ? `Its ${pluralize(deleting.ideaCount, 'idea')} ${deleting.ideaCount === 1 ? 'is' : 'are'} kept and moved to “No group”.`
            : 'The group is empty.'
        }
        confirmLabel="Delete group"
        onConfirm={() =>
          removeGroup
            .mutateAsync(deleting!.id)
            .then(() => {
              if (groupId === deleting!.id) setFilter('group', undefined);
              toast.success('Group deleted');
            })
            .catch((e) => toast.error("Couldn't delete the group", { description: apiErrorMessage(e) }))
        }
      />
    </>
  );
}

function GroupLink({
  label,
  count,
  active,
  onClick,
  icon,
  menu,
  title,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  menu?: React.ReactNode;
  title?: string;
}) {
  return (
    <div className={cn('group flex items-center gap-1 rounded-lg pr-1 transition-colors', active ? 'bg-primary-soft text-primary-soft-foreground' : 'hover:bg-accent')}>
      <button
        type="button"
        onClick={onClick}
        title={title}
        aria-current={active ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={cn('flex size-4 shrink-0 items-center justify-center', !active && 'text-muted-foreground')}>{icon}</span>
        <span className="truncate">{label}</span>
        <span className={cn('ml-auto text-xs tabular-nums', active ? 'text-primary-soft-foreground' : 'text-muted-foreground')}>{count}</span>
      </button>
      {menu}
    </div>
  );
}

function IdeaCard({ idea, showGroup }: { idea: IdeaSummaryDto; showGroup: boolean }) {
  const author = idea.author?.name ?? 'Former member';
  return (
    <Link
      to={`/ideas/${idea.id}`}
      className="group flex h-full flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs outline-none transition-[border-color,box-shadow] hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="space-y-1.5">
        {showGroup && idea.group && <GroupBadge group={idea.group} />}
        <h2 className="line-clamp-2 font-display text-base font-semibold leading-snug group-hover:text-primary">{idea.title}</h2>
        {idea.excerpt && <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">{idea.excerpt}</p>}
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <Avatar name={author} src={idea.author?.avatarUrl} seed={idea.author?.userId} size="xs" />
          <span className="truncate">{author}</span>
        </span>
        <span title={formatDateTime(idea.lastActivityAt)}>{formatRelative(idea.lastActivityAt)}</span>
        <span className="ml-auto flex items-center gap-2.5">
          {idea.openThreadCount > 0 && (
            <Badge variant="warning" className="gap-1">
              <TextQuote /> {idea.openThreadCount} open
            </Badge>
          )}
          <span className="flex items-center gap-1" aria-label={pluralize(idea.commentCount, 'comment')}>
            <MessageSquare className="size-3.5" /> {idea.commentCount}
          </span>
        </span>
      </div>
    </Link>
  );
}
