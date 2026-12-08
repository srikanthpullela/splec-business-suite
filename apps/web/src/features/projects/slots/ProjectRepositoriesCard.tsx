import { useState } from 'react';
import { FolderGit2, GitBranch, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { useProjectCiRuns, useProjectRepositories } from '@/features/integrations/github/api';
import { BetaBadge, CiRunBadge, LinkRepositoryDialog } from '@/features/integrations/github/components';

/**
 * Project overview card (GitHub connector, Beta): linked repositories and the latest GitHub Actions runs.
 * Renders nothing when GitHub isn't connected and no repository is linked.
 */
export function ProjectRepositoriesCard({ projectId }: { projectId: string }) {
  const { can } = useAuth();
  const repos = useProjectRepositories(projectId);
  const hasRepos = (repos.data?.repositories.length ?? 0) > 0;
  const runs = useProjectCiRuns(projectId, 10, hasRepos);
  const [linkOpen, setLinkOpen] = useState(false);
  const d = repos.data;
  if (!d || (!d.githubConnected && !hasRepos)) return null;
  const canLink = can('integrations.manage') && d.githubConnected;

  return (
    <>
      <Card className="mt-4">
        <CardHeader className="flex-row items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              Repositories &amp; builds <BetaBadge />
            </CardTitle>
            <CardDescription>From GitHub. Build status is read-only — Elqyra never triggers deployments.</CardDescription>
          </div>
          {canLink && (
            <Button size="sm" variant="outline" onClick={() => setLinkOpen(true)}>
              <Plus /> Link repository
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid gap-6 md:grid-cols-2">
          <section aria-label="Linked repositories" className="min-w-0 space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Repositories</h4>
            {!hasRepos ? (
              <p className="text-sm text-muted-foreground">No repositories linked to this project yet.{canLink ? '' : ' Ask an admin to link one.'}</p>
            ) : (
              <ul className="space-y-1.5">
                {d.repositories.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 text-sm">
                    <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1.5 font-medium hover:underline">
                      <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{r.repoFullName}</span>
                    </a>
                    <span className="shrink-0 text-xs text-muted-foreground" title={r.lastDelivery ? formatDateTime(r.lastDelivery.at) : undefined}>
                      {!r.webhookSecretSet ? 'Webhook secret missing' : r.lastDelivery ? `Last event ${formatRelative(r.lastDelivery.at)}` : 'Waiting for the first event'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Latest CI runs" className="min-w-0 space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Latest CI runs</h4>
            {!hasRepos ? (
              <p className="text-sm text-muted-foreground">Link a repository to see GitHub Actions results here.</p>
            ) : runs.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-4/5" />
              </div>
            ) : runs.error ? (
              <ErrorState error={runs.error} onRetry={() => void runs.refetch()} compact />
            ) : !runs.data?.length ? (
              <p className="text-sm text-muted-foreground">No workflow runs received yet. They appear when GitHub Actions runs on a linked repository.</p>
            ) : (
              <ul className="space-y-1.5">
                {runs.data.map((run) => (
                  <li key={run.id} className="flex items-center gap-2 text-sm">
                    <CiRunBadge run={run} />
                    {run.url ? (
                      <a href={run.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                        {run.workflow ?? 'Workflow'}
                        {run.runNumber ? ` #${run.runNumber}` : ''}
                      </a>
                    ) : (
                      <span className="min-w-0 flex-1 truncate">{run.workflow ?? 'Workflow'}</span>
                    )}
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title={formatDateTime(run.occurredAt ?? run.updatedAt)}>
                      {run.branch && (
                        <>
                          <GitBranch className="size-3" aria-hidden /> {run.branch} ·
                        </>
                      )}{' '}
                      {formatRelative(run.occurredAt ?? run.updatedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </CardContent>
      </Card>
      {canLink && <LinkRepositoryDialog open={linkOpen} onOpenChange={setLinkOpen} projectId={projectId} />}
    </>
  );
}
