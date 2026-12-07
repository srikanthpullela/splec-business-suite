import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Globe, Send } from 'lucide-react';
import type { PortalAdminTaskDto } from '@splec/shared';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatRelative } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useClientThread, usePortalAdminTask, useReplyToClient, useUpdateTaskClientVisibility } from '@/features/portal/api';

/**
 * Task drawer slot: "Visible to client" switch (when the project is shared in the client portal) and the
 * client-visible discussion with a reply box. Requires `tasks.update`; renders nothing for tasks whose
 * project has no client.
 */
export function TaskClientVisibility({ taskId }: { taskId: string; projectId: string }) {
  const { can } = useAuth();
  if (!can('tasks.update')) return null;
  return <ClientVisibility taskId={taskId} />;
}

function ClientVisibility({ taskId }: { taskId: string }) {
  const { can } = useAuth();
  const q = usePortalAdminTask(taskId);
  const update = useUpdateTaskClientVisibility(taskId);

  if (q.isLoading) return <Skeleton className="h-16 w-full" />;
  const t = q.data;
  if (q.error || !t || !t.client) return null;
  const client = t.client;

  return (
    <section className="space-y-2" aria-labelledby={`client-portal-${taskId}`}>
      <h3 id={`client-portal-${taskId}`} className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Globe className="size-3.5" /> Client portal
      </h3>
      <div className="space-y-3 rounded-lg border p-3">
        {t.project.clientPortalVisible ? (
          <label className="flex items-start justify-between gap-4">
            <span className="space-y-0.5">
              <span className="block text-sm font-medium">Visible to client</span>
              <span className="block text-xs text-muted-foreground">
                {client.name} can follow this task’s status and due date and reply in their portal. Description, internal comments, estimates and time stay private.
              </span>
            </span>
            <Switch
              checked={t.clientVisible}
              disabled={!t.canEdit || update.isPending}
              aria-label="Visible to client"
              onCheckedChange={(v) =>
                update.mutate(v, {
                  onSuccess: () => toast.success(v ? `Shared with ${client.name}` : `Hidden from ${client.name}`),
                  onError: (e) => toast.error('Couldn’t change client visibility', { description: apiErrorMessage(e) }),
                })
              }
            />
          </label>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t.project.name} isn’t shared with {client.name} yet, so its tasks can’t be shown to them.{' '}
            {can('portal.manage') ? (
              <Link to={`/settings/client-portal?client=${client.id}`} className="font-medium text-primary hover:underline">
                Enable it in Client portal settings
              </Link>
            ) : (
              'Ask an admin to enable it in Client portal settings.'
            )}
          </p>
        )}
        {t.clientVisible && t.project.clientPortalVisible && <ClientThread task={t} clientName={client.name} />}
      </div>
    </section>
  );
}

function ClientThread({ task, clientName }: { task: PortalAdminTaskDto; clientName: string }) {
  const q = useClientThread(task.id);
  const reply = useReplyToClient(task.id);
  const [body, setBody] = useState('');
  const send = () => {
    const text = body.trim();
    if (!text) return;
    reply.mutate(text, {
      onSuccess: () => {
        setBody('');
        toast.success(`Reply sent to ${clientName}`);
      },
      onError: (e) => toast.error('Couldn’t send the reply', { description: apiErrorMessage(e) }),
    });
  };

  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Discussion with {clientName}</p>
        {task.portalUsers === 0 && <Badge variant="warning">No portal users yet</Badge>}
      </div>
      {q.isLoading ? (
        <Skeleton className="h-10 w-full" />
      ) : !q.data?.length ? (
        <p className="text-xs text-muted-foreground">No messages with the client yet. Comments in the Comments tab below stay internal.</p>
      ) : (
        <ol className="space-y-2.5">
          {q.data.map((c) => (
            <li key={c.id} className={cn('rounded-lg px-3 py-2 text-sm', c.author?.kind === 'CLIENT' ? 'border bg-card' : 'bg-muted')}>
              <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                <span className="font-medium text-foreground">{c.isMine ? 'You' : (c.author?.name ?? 'Former user')}</span>
                <span className="text-muted-foreground">{c.author?.kind === 'CLIENT' ? clientName : 'Team'}</span>
                <span className="text-muted-foreground">{formatRelative(c.createdAt)}</span>
              </div>
              <p className="mt-0.5 whitespace-pre-wrap">{c.body}</p>
            </li>
          ))}
        </ol>
      )}
      {task.canComment && (
        <div className="space-y-2">
          <Textarea
            rows={2}
            value={body}
            maxLength={5000}
            aria-label={`Reply to ${clientName}`}
            placeholder={`Reply to ${clientName} — visible in their portal…`}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Use the Comments tab for internal notes.</span>
            <Button size="sm" onClick={send} loading={reply.isPending} disabled={!body.trim()}>
              {!reply.isPending && <Send />} Reply to client
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
