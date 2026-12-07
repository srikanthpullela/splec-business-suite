import { useState, type ReactNode } from 'react';
import { GitCommitHorizontal, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react';
import type { JiraIssueLinkDto, PullRequestLinkDto } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import { useTaskDevLinks } from '@/features/integrations/github/api';
import { PrStateBadge } from '@/features/integrations/github/components';

const COMMITS_PREVIEW = 5;

function PrIcon({ pr }: { pr: PullRequestLinkDto }) {
  if (pr.prState === 'merged') return <GitMerge className="size-4 text-primary" aria-hidden />;
  if (pr.prState === 'closed') return <GitPullRequestClosed className="size-4 text-destructive" aria-hidden />;
  if (pr.draft) return <GitPullRequestDraft className="size-4 text-muted-foreground" aria-hidden />;
  return <GitPullRequest className="size-4 text-success" aria-hidden />;
}

function jiraVariant(i: JiraIssueLinkDto) {
  if (i.statusCategory === 'done') return 'success' as const;
  if (i.statusCategory === 'indeterminate') return 'info' as const;
  return 'neutral' as const;
}

function Row({ icon, title, meta, aside }: { icon: ReactNode; title: ReactNode; meta?: ReactNode; aside?: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/50">
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{title}</div>
        {meta && <div className="truncate text-xs text-muted-foreground">{meta}</div>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </li>
  );
}

const link = 'hover:underline focus-visible:underline focus-visible:outline-none';

/**
 * "Development" section of the task drawer (GitHub & Jira connectors, Beta): linked commits, pull requests
 * and the Jira issue. Renders nothing when nothing is linked and neither integration is connected.
 */
export function TaskDevelopmentPanel({ taskId, taskKey }: { taskId: string; taskKey: string }) {
  const q = useTaskDevLinks(taskId);
  const [showAll, setShowAll] = useState(false);
  const d = q.data;
  if (!d) return null;
  const total = d.commits.length + d.pullRequests.length + d.jiraIssues.length;
  if (total === 0 && !d.connected.github && !d.connected.jira) return null;
  const commits = showAll ? d.commits : d.commits.slice(0, COMMITS_PREVIEW);

  return (
    <section className="space-y-2" aria-labelledby={`dev-${taskId}`}>
      <div className="flex items-center justify-between">
        <h3 id={`dev-${taskId}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Development
        </h3>
        <Badge variant="neutral" title="GitHub and Jira connectors are in Beta">
          Beta
        </Badge>
      </div>

      {total === 0 ? (
        <p className="text-sm text-muted-foreground">
          {d.connected.github ? (
            <>
              Nothing linked yet. Mention <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{taskKey}</code> in a commit message, pull
              request title or branch name.
            </>
          ) : (
            'No linked Jira issue or GitHub activity yet.'
          )}
        </p>
      ) : (
        <ul className="-mx-2">
          {d.jiraIssues.map((i) => (
            <Row
              key={i.id}
              icon={<span className="rounded bg-info/12 px-1 text-[9px] font-semibold leading-4 text-info">JIRA</span>}
              title={
                <>
                  {i.url ? (
                    <a href={i.url} target="_blank" rel="noreferrer" className={cn('font-medium', link)}>
                      {i.key}
                    </a>
                  ) : (
                    <span className="font-medium">{i.key}</span>
                  )}{' '}
                  <span className="text-muted-foreground">{i.title}</span>
                </>
              }
              meta={i.issueType ? `Jira ${i.issueType.toLowerCase()} · imported` : 'Imported from Jira'}
              aside={i.status ? <Badge variant={jiraVariant(i)}>{i.status}</Badge> : undefined}
            />
          ))}
          {d.pullRequests.map((pr) => (
            <Row
              key={pr.id}
              icon={<PrIcon pr={pr} />}
              title={
                <a href={pr.url ?? undefined} target="_blank" rel="noreferrer" className={cn('font-medium', link)}>
                  {pr.title ?? `Pull request #${pr.number}`}
                </a>
              }
              meta={
                <span title={formatDateTime(pr.updatedAt)}>
                  {pr.repo}#{pr.number}
                  {pr.branch ? ` · ${pr.branch}` : ''}
                  {pr.author ? ` · ${pr.author}` : ''} · updated {formatRelative(pr.updatedAt)}
                </span>
              }
              aside={<PrStateBadge state={pr.prState} draft={pr.draft} />}
            />
          ))}
          {commits.map((c) => (
            <Row
              key={c.id}
              icon={<GitCommitHorizontal className="size-4 text-muted-foreground" aria-hidden />}
              title={
                <>
                  <a href={c.url ?? undefined} target="_blank" rel="noreferrer" className={cn('font-mono text-xs text-muted-foreground', link)} title={c.sha}>
                    {c.shortSha}
                  </a>{' '}
                  <span title={c.message}>{c.title ?? c.message.split('\n')[0]}</span>
                </>
              }
              meta={
                <span title={c.occurredAt ? formatDateTime(c.occurredAt) : undefined}>
                  {c.author ?? 'Unknown author'}
                  {c.branch ? ` · ${c.branch}` : ''}
                  {c.repo ? ` · ${c.repo}` : ''}
                  {c.occurredAt ? ` · ${formatRelative(c.occurredAt)}` : ''}
                </span>
              }
            />
          ))}
        </ul>
      )}
      {d.commits.length > COMMITS_PREVIEW && (
        <Button size="sm" variant="ghost" onClick={() => setShowAll((s) => !s)}>
          {showAll ? 'Show fewer commits' : `Show all ${d.commits.length} commits`}
        </Button>
      )}
    </section>
  );
}
