import { useState } from 'react';
import { toast } from 'sonner';
import { ArrowRightLeft, CalendarClock, Mail, MessageSquare, Phone, StickyNote, Users } from 'lucide-react';
import { MANUAL_CRM_ACTIVITY_TYPES, enumLabel, type CrmActivityDto, type CrmActivityInput, type CrmActivityType, type Paginated } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';

const ICONS: Record<CrmActivityType, typeof StickyNote> = {
  NOTE: StickyNote,
  CALL: Phone,
  EMAIL: Mail,
  MEETING: Users,
  FOLLOW_UP: CalendarClock,
  STAGE_CHANGE: ArrowRightLeft,
};

const TONES: Record<CrmActivityType, string> = {
  NOTE: 'bg-muted text-muted-foreground',
  CALL: 'bg-info/12 text-info',
  EMAIL: 'bg-primary-soft text-primary-soft-foreground',
  MEETING: 'bg-success/12 text-success',
  FOLLOW_UP: 'bg-warning/15 text-warning',
  STAGE_CHANGE: 'bg-muted text-foreground',
};

type ManualType = (typeof MANUAL_CRM_ACTIVITY_TYPES)[number];

export function ActivityComposer({ onSubmit, disabled }: { onSubmit: (input: CrmActivityInput) => Promise<unknown>; disabled?: boolean }) {
  const [type, setType] = useState<ManualType>('NOTE');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!content.trim()) return;
    setBusy(true);
    try {
      await onSubmit({ type, content: content.trim() });
      setContent('');
      toast.success(`${enumLabel(type)} logged`);
    } catch (e) {
      toast.error("Couldn't save activity", { description: apiErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border bg-card p-3 shadow-xs">
      <div className="mb-2 flex flex-wrap gap-1" role="radiogroup" aria-label="Activity type">
        {MANUAL_CRM_ACTIVITY_TYPES.map((t) => {
          const Icon = ICONS[t];
          return (
            <Button key={t} type="button" size="sm" role="radio" aria-checked={type === t} variant={type === t ? 'secondary' : 'ghost'} onClick={() => setType(t)}>
              <Icon /> {enumLabel(t)}
            </Button>
          );
        })}
      </div>
      <Textarea
        rows={3}
        value={content}
        disabled={disabled}
        aria-label="Activity details"
        placeholder={type === 'CALL' ? 'Call summary…' : type === 'EMAIL' ? 'What was sent or received…' : type === 'MEETING' ? 'Meeting notes…' : type === 'FOLLOW_UP' ? 'Follow-up details…' : 'Add a note…'}
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
        }}
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">⌘/Ctrl + Enter to save</p>
        <Button size="sm" onClick={submit} loading={busy} disabled={disabled || !content.trim()}>
          Log {enumLabel(type).toLowerCase()}
        </Button>
      </div>
    </div>
  );
}

export function ActivityTimeline({
  query,
}: {
  query: { data?: Paginated<CrmActivityDto>; isLoading: boolean; error: unknown; refetch: () => unknown };
}) {
  if (query.isLoading) {
    return (
      <div className="space-y-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="size-8 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (query.error) return <ErrorState error={query.error} onRetry={() => query.refetch()} compact />;
  const items = query.data?.items ?? [];
  if (!items.length) return <EmptyState compact icon={MessageSquare} title="No activity yet" description="Calls, emails, meetings and notes will appear here." />;
  return (
    <ol className="relative space-y-5 before:absolute before:inset-y-1 before:left-4 before:w-px before:bg-border">
      {items.map((a) => {
        const Icon = ICONS[a.type];
        return (
          <li key={a.id} className="relative flex gap-3">
            <span className={cn('z-10 flex size-8 shrink-0 items-center justify-center rounded-full ring-4 ring-background', TONES[a.type])}>
              <Icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-sm">
                <span className="font-medium">{a.author?.name ?? 'System'}</span>{' '}
                <span className="text-muted-foreground">{a.type === 'STAGE_CHANGE' ? 'changed the stage' : `logged ${enumLabel(a.type).toLowerCase()}`}</span>
                <time className="ml-1.5 text-xs text-muted-foreground" dateTime={a.occurredAt} title={formatDateTime(a.occurredAt)}>
                  · {formatRelative(a.occurredAt)}
                </time>
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground/90">{a.content}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
