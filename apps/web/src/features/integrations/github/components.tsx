import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, CircleCheck, Copy, ExternalLink, Eye, EyeOff, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  GITHUB_WEBHOOK_EVENTS,
  linkRepositorySchema,
  type CiRunDto,
  type InboundWebhookEventDto,
  type LinkRepositoryResultDto,
  type PullRequestState,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/error-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useProjectOptions } from '@/features/projects/api';
import { useGithubRepos, useLinkRepository } from './api';

export function BetaBadge() {
  return (
    <Badge variant="info" title="Works today; the feature set is still growing.">
      Beta
    </Badge>
  );
}

export function PrStateBadge({ state, draft }: { state: PullRequestState; draft?: boolean }) {
  if (state === 'open' && draft) return <Badge variant="neutral">Draft</Badge>;
  const map: Record<PullRequestState, [BadgeVariant, string]> = { open: ['success', 'Open'], merged: ['default', 'Merged'], closed: ['danger', 'Closed'] };
  const [variant, label] = map[state];
  return <Badge variant={variant}>{label}</Badge>;
}

const RUN_LABELS: Record<string, [BadgeVariant, string]> = {
  success: ['success', 'Success'],
  failure: ['danger', 'Failed'],
  timed_out: ['danger', 'Timed out'],
  startup_failure: ['danger', 'Startup failure'],
  cancelled: ['neutral', 'Cancelled'],
  skipped: ['neutral', 'Skipped'],
  stale: ['neutral', 'Stale'],
  neutral: ['neutral', 'Neutral'],
  action_required: ['warning', 'Action required'],
};

export function CiRunBadge({ run }: { run: Pick<CiRunDto, 'status' | 'conclusion'> }) {
  if (run.conclusion) {
    const [variant, label] = RUN_LABELS[run.conclusion] ?? ['neutral', run.conclusion];
    return (
      <Badge variant={variant} dot>
        {label}
      </Badge>
    );
  }
  return (
    <Badge variant="info" dot>
      {run.status === 'queued' || run.status === 'requested' || run.status === 'waiting' ? 'Queued' : 'In progress'}
    </Badge>
  );
}

export function DeliveryBadge({ event }: { event: Pick<InboundWebhookEventDto, 'status' | 'signatureValid'> }) {
  if (!event.signatureValid) return <Badge variant="danger">Rejected</Badge>;
  const map: Record<InboundWebhookEventDto['status'], [BadgeVariant, string]> = {
    PROCESSED: ['success', 'Processed'],
    IGNORED: ['neutral', 'Ignored'],
    FAILED: ['danger', 'Failed'],
    RECEIVED: ['warning', 'Processing'],
  };
  const [variant, label] = map[event.status];
  return <Badge variant={variant}>{label}</Badge>;
}

/** Read-only value with a copy button; `secret` values are masked until revealed. */
export function CopyField({ label, value, secret, description }: { label: string; value: string; secret?: boolean; description?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(!secret);
  const copy = () =>
    navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => toast.error("Couldn't copy — select the text and copy it manually"));
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-subtle px-3 py-2 font-mono text-xs whitespace-nowrap select-all">
          {revealed ? value : '•'.repeat(Math.min(value.length, 32))}
        </code>
        {secret && (
          <Button type="button" size="icon-sm" variant="outline" onClick={() => setRevealed((r) => !r)} aria-label={revealed ? 'Hide secret' : 'Reveal secret'}>
            {revealed ? <EyeOff /> : <Eye />}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={copy}>
          {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}

const EVENT_NAMES: Record<(typeof GITHUB_WEBHOOK_EVENTS)[number], string> = { push: 'Pushes', pull_request: 'Pull requests', workflow_run: 'Workflow runs' };

/** Step-by-step instructions for adding the webhook by hand (shown when Elqyra couldn't create it). */
export function ManualWebhookSetup({ result }: { result: LinkRepositoryResultDto }) {
  const repo = result.repository.repoFullName;
  return (
    <div className="space-y-4">
      <Alert variant="warning" title="Add the webhook in GitHub">
        {result.message}
      </Alert>
      <ol className="list-decimal space-y-3 pl-5 text-sm">
        <li>
          Open{' '}
          <a href={`https://github.com/${repo}/settings/hooks/new`} target="_blank" rel="noreferrer" className="font-medium underline">
            {repo} → Settings → Webhooks → Add webhook <ExternalLink className="inline size-3" />
          </a>
        </li>
        <li className="space-y-2">
          <CopyField label="Payload URL" value={result.webhookUrl} />
          <p className="text-xs text-muted-foreground">
            Content type: <code>application/json</code>. GitHub must be able to reach this address — a localhost URL only works with a tunnel.
          </p>
        </li>
        {result.secret && (
          <li>
            <CopyField label="Secret" value={result.secret} secret description="Shown only once. If you lose it, unlink the repository and link it again to get a new secret." />
          </li>
        )}
        <li>
          Under <em>Which events</em>, choose <strong>Let me select individual events</strong> and tick {GITHUB_WEBHOOK_EVENTS.map((e) => EVENT_NAMES[e]).join(', ')}. Keep{' '}
          <strong>Active</strong> checked and save. GitHub sends a ping that appears under recent deliveries.
        </li>
      </ol>
    </div>
  );
}

/** Picks an accessible repository (and a project unless fixed) and links them; shows the webhook outcome. */
export function LinkRepositoryDialog({ open, onOpenChange, projectId }: { open: boolean; onOpenChange: (open: boolean) => void; projectId?: string }) {
  const repos = useGithubRepos(open);
  const projects = useProjectOptions(open && !projectId);
  const link = useLinkRepository();
  const [filter, setFilter] = useState('');
  const [repo, setRepo] = useState('');
  const [project, setProject] = useState(projectId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LinkRepositoryResultDto | null>(null);

  useEffect(() => {
    if (open) {
      setFilter('');
      setRepo('');
      setProject(projectId ?? '');
      setError(null);
      setResult(null);
    }
  }, [open, projectId]);

  const options = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return (repos.data ?? [])
      .filter((r) => !term || r.fullName.toLowerCase().includes(term))
      .map((r) => ({
        value: r.fullName,
        label: `${r.fullName}${r.private ? ' · private' : ''}${r.linkedProject ? ` — linked to ${r.linkedProject.code}` : ''}`,
        disabled: !!r.linkedProject,
      }));
  }, [repos.data, filter]);

  const submit = async () => {
    setError(null);
    const parsed = linkRepositorySchema.safeParse({ repoFullName: repo });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Choose a repository');
    if (!project) return setError('Choose a project');
    try {
      const res = await link.mutateAsync({ projectId: project, ...parsed.data });
      setResult(res);
      if (res.webhookCreated) toast.success(`${res.repository.repoFullName} linked`, { description: 'Webhook created on GitHub.' });
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{result ? 'Repository linked' : 'Link a GitHub repository'}</DialogTitle>
          <DialogDescription>
            {result
              ? `${result.repository.repoFullName} → ${result.repository.project.code} · ${result.repository.project.name}`
              : 'Commits, pull requests and CI runs from this repository will show up on the project and its tasks.'}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          result.webhookCreated ? (
            <Alert variant="success" title="Webhook created">
              GitHub will now send pushes, pull requests and workflow runs to Elqyra. Mention task keys such as <code>{result.repository.project.code}-12</code> in commit
              messages, pull request titles or branch names to link them.
            </Alert>
          ) : (
            <ManualWebhookSetup result={result} />
          )
        ) : (
          <div className="space-y-4">
            {repos.error ? (
              <ErrorState error={repos.error} onRetry={() => void repos.refetch()} compact title="Couldn't load repositories from GitHub" />
            ) : (
              <FormField label="Repository" required description="Repositories the connected token can access. Each repository can be linked to one project.">
                <div className="space-y-2">
                  <Input leading={<Search />} placeholder="Filter repositories…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter repositories" />
                  {repos.isLoading ? (
                    <Skeleton className="h-9 w-full" />
                  ) : (
                    <Select value={repo} onChange={(e) => setRepo(e.target.value)} placeholder={options.length ? 'Choose a repository' : 'No repositories found'} options={options} aria-label="Repository" />
                  )}
                </div>
              </FormField>
            )}
            {!projectId && (
              <FormField label="Project" required>
                {projects.isLoading ? (
                  <Skeleton className="h-9 w-full" />
                ) : (
                  <Select
                    value={project}
                    onChange={(e) => setProject(e.target.value)}
                    placeholder="Choose a project"
                    options={(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                    aria-label="Project"
                  />
                )}
              </FormField>
            )}
            {error && <Alert variant="danger">{error}</Alert>}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button onClick={() => onOpenChange(false)}>
              <CircleCheck /> {result.webhookCreated ? 'Done' : "I've added the webhook"}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={() => void submit()} loading={link.isPending} disabled={!repo || !project}>
                Link repository
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Small muted inline separator dot. */
export function Dot({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('text-muted-foreground/60', className)}>
      ·
    </span>
  );
}
