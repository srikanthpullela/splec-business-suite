import type { ComponentType } from 'react';
import { useNavigate } from 'react-router';
import {
  AtSign,
  Banknote,
  Bell,
  BellOff,
  Briefcase,
  CheckCheck,
  CircleCheck,
  Flag,
  Lightbulb,
  ListTodo,
  MessageSquareQuote,
  Plug,
  Receipt,
  Target,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Pagination } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useListParams } from '@/lib/hooks';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import {
  useDeleteNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadCount,
  type NotificationItem,
} from './api';

const TYPE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  'task.assigned': ListTodo,
  'task.commented': AtSign,
  'task.completed': CircleCheck,
  'project.created': Briefcase,
  'milestone.completed': Flag,
  'lead.converted': Target,
  'payment.received': Banknote,
  'invoice.overdue': Receipt,
  'member.joined': UserPlus,
  'integration.error': Plug,
  'idea.created': Lightbulb,
  'idea.commented': MessageSquareQuote,
};

const TYPE_TONE: Record<string, string> = {
  'invoice.overdue': 'bg-destructive/10 text-destructive',
  'integration.error': 'bg-warning/12 text-warning',
  'payment.received': 'bg-success/12 text-success',
  'task.completed': 'bg-success/12 text-success',
  'milestone.completed': 'bg-success/12 text-success',
};

export default function NotificationsPage() {
  const navigate = useNavigate();
  const { params, setPage, setPageSize, filter, setFilter } = useListParams({ pageSize: 20 });
  const unreadOnly = filter('filter') === 'unread';
  const list = useNotifications({ page: params.page, pageSize: params.pageSize, unread: unreadOnly });
  const unread = useUnreadCount();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const remove = useDeleteNotification();
  const unreadCount = unread.data?.count ?? 0;

  const open = (n: NotificationItem) => {
    if (!n.readAt) markRead.mutate(n.id);
    if (n.link) navigate(n.link);
  };

  const onMarkAll = () =>
    markAll.mutate(undefined, {
      onSuccess: (r) => toast.success(r.updated ? `Marked ${r.updated} as read` : 'Everything is already read'),
      onError: (err) => toast.error("Couldn't mark notifications as read", { description: apiErrorMessage(err) }),
    });

  const onDelete = (n: NotificationItem) =>
    remove.mutate(n.id, {
      onSuccess: () => toast.success('Notification deleted'),
      onError: (err) => toast.error("Couldn't delete notification", { description: apiErrorMessage(err) }),
    });

  const items = list.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Assignments, comments, payments and alerts that need your attention."
        actions={
          <Button variant="outline" onClick={onMarkAll} loading={markAll.isPending} disabled={unreadCount === 0}>
            <CheckCheck /> Mark all as read
          </Button>
        }
      />

      <Tabs value={unreadOnly ? 'unread' : 'all'} onValueChange={(v) => setFilter('filter', v === 'unread' ? 'unread' : undefined)} className="mb-4">
        <TabsList variant="pill">
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="unread">
            Unread
            {unreadCount > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground">{unreadCount > 99 ? '99+' : unreadCount}</span>
            )}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <Card className="overflow-hidden">
        {list.isLoading ? (
          <div className="divide-y">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-start gap-3 p-4">
                <Skeleton className="size-9 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : list.error && !list.data ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={unreadOnly ? BellOff : Bell}
            title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}
            description={unreadOnly ? "You're all caught up." : 'Task assignments, comments, payments and alerts will appear here.'}
          />
        ) : (
          <>
            <ul className={cn('divide-y', list.isPlaceholderData && 'opacity-70')}>
              {items.map((n) => {
                const Icon = TYPE_ICONS[n.type] ?? Bell;
                const isUnread = !n.readAt;
                return (
                  <li key={n.id} className={cn('group relative flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-accent/60', isUnread && 'bg-primary-soft/40')}>
                    <span className={cn('mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg', TYPE_TONE[n.type] ?? 'bg-primary-soft text-primary-soft-foreground')}>
                      <Icon className="size-4" />
                    </span>
                    <button
                      type="button"
                      onClick={() => open(n)}
                      className="min-w-0 flex-1 text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                    >
                      <p className={cn('text-sm', isUnread ? 'font-semibold' : 'font-medium text-foreground/90')}>{n.title}</p>
                      {n.body && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{n.body}</p>}
                      <Tooltip content={formatDateTime(n.createdAt)}>
                        <span className="mt-1 inline-block text-xs text-muted-foreground">{formatRelative(n.createdAt)}</span>
                      </Tooltip>
                    </button>
                    <div className="relative z-10 flex shrink-0 items-center gap-1">
                      {isUnread && <span className="mr-1 size-2 rounded-full bg-primary" aria-label="Unread" />}
                      {isUnread && (
                        <Tooltip content="Mark as read">
                          <Button variant="ghost" size="icon-sm" aria-label="Mark as read" onClick={() => markRead.mutate(n.id)}>
                            <CheckCheck />
                          </Button>
                        </Tooltip>
                      )}
                      <Tooltip content="Delete">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete notification"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => onDelete(n)}
                          disabled={remove.isPending && remove.variables === n.id}
                        >
                          <Trash2 />
                        </Button>
                      </Tooltip>
                    </div>
                  </li>
                );
              })}
            </ul>
            {list.data && list.data.total > list.data.pageSize && (
              <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            )}
          </>
        )}
      </Card>
    </>
  );
}
