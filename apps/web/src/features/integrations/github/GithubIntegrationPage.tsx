import { useState } from 'react';
import { Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CircleCheck, CircleMinus, ExternalLink, FolderGit2, KeyRound, Plug, Plus, ShieldCheck, Unlink, Unplug, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import { GITHUB_TOKEN_PERMISSIONS, GITHUB_TOKEN_URL, INTEGRATION_PROVIDER_BY_KEY, githubConnectSchema, type GithubAccountDto, type RepositoryLinkDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { ProviderTile } from '../ProviderTile';
import { useConnectGithub, useDisconnectConnection, useGithubEvents, useGithubLinks, useGithubStatus, useUnlinkRepository } from './api';
import { BetaBadge, DeliveryBadge, LinkRepositoryDialog } from './components';

type ConnectIn = z.input<typeof githubConnectSchema>;
type ConnectOut = z.output<typeof githubConnectSchema>;

const PROVIDER = INTEGRATION_PROVIDER_BY_KEY.github;

export default function GithubIntegrationPage() {
  useBreadcrumb('GitHub');
  const { can } = useAuth();
  const canManage = can('integrations.manage');
  const status = useGithubStatus();
  const disconnect = useDisconnectConnection();
  const [linkOpen, setLinkOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const connection = status.data?.connection ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <ProviderTile name={PROVIDER?.name ?? 'GitHub'} color={PROVIDER?.color ?? '#111827'} size="sm" /> GitHub
          </span>
        }
        meta={
          <>
            <BetaBadge />
            {connection && (
              <Badge variant={connection.status === 'ERROR' ? 'danger' : 'success'} dot>
                {connection.status === 'ERROR' ? 'Needs attention' : 'Connected'}
              </Badge>
            )}
          </>
        }
        description="Link repositories to projects and see commits, pull requests and CI runs next to the tasks they belong to."
        actions={
          connection && canManage ? (
            <Button onClick={() => setLinkOpen(true)}>
              <Plus /> Link repository
            </Button>
          ) : undefined
        }
      />

      {status.isLoading ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-64 rounded-xl lg:col-span-2" />
          <Skeleton className="h-64 rounded-xl" />
        </div>
      ) : status.error ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="min-w-0 space-y-6 lg:col-span-2">
            {connection ? (
              <>
                <AccountCard connection={connection} canManage={canManage} onReplace={() => setReplacing((r) => !r)} onDisconnect={() => setConfirmDisconnect(true)} />
                {replacing && canManage && <ConnectCard replacing onDone={() => setReplacing(false)} />}
                <LinkedRepositoriesCard canManage={canManage} onLink={() => setLinkOpen(true)} />
                <DeliveriesCard />
              </>
            ) : canManage ? (
              <ConnectCard />
            ) : (
              <Alert variant="info" title="GitHub isn't connected">
                Ask a company admin with integration permissions to connect GitHub.
              </Alert>
            )}
          </div>
          <aside className="space-y-6">
            <CapabilitiesCard />
          </aside>
        </div>
      )}

      <LinkRepositoryDialog open={linkOpen} onOpenChange={setLinkOpen} />
      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        destructive
        title="Disconnect GitHub?"
        description="Elqyra deletes the stored token and every webhook secret, unlinks all repositories and removes the webhooks it created (best effort). Commits and pull requests already linked stay on tasks as history. Also revoke the token in your GitHub settings."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          if (!connection) return;
          try {
            await disconnect.mutateAsync(connection.id);
            setReplacing(false);
            toast.success('GitHub disconnected');
          } catch (e) {
            toast.error("Couldn't disconnect GitHub", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
    </div>
  );
}

function ConnectCard({ replacing, onDone }: { replacing?: boolean; onDone?: () => void }) {
  const connect = useConnectGithub();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ConnectIn, unknown, ConnectOut>({ resolver: zodResolver(githubConnectSchema), defaultValues: { token: '' } });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const res = await connect.mutateAsync(values);
      reset({ token: '' });
      toast.success(res.message);
      onDone?.();
    } catch (e) {
      if (!applyApiErrors(e, setError)) setError('token', { type: 'server', message: apiErrorMessage(e) });
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{replacing ? 'Replace the access token' : 'Connect GitHub'}</CardTitle>
        <CardDescription>
          Elqyra uses a fine-grained personal access token. It's checked with GitHub, stored encrypted for your company only, and never shown again.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            In GitHub open{' '}
            <a href={GITHUB_TOKEN_URL} target="_blank" rel="noreferrer" className="font-medium underline">
              Settings → Developer settings → Fine-grained tokens <ExternalLink className="inline size-3" />
            </a>{' '}
            and generate a new token.
          </li>
          <li>
            Pick the resource owner (your organisation) and <strong>Only select repositories</strong>, then choose the repositories you want to link.
          </li>
          <li>Under Repository permissions grant:</li>
        </ol>
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-subtle text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Permission</th>
                <th className="px-3 py-2 font-medium">Access</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Used for</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {GITHUB_TOKEN_PERMISSIONS.map((p) => (
                <tr key={p.name}>
                  <td className="px-3 py-2 font-medium">{p.name}</td>
                  <td className="px-3 py-2">{p.access}</td>
                  <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">{p.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">GitHub adds Metadata (read-only) automatically. Set an expiry you're comfortable with — you can replace the token here at any time.</p>
        <form onSubmit={onSubmit} noValidate className="space-y-3">
          <FormField label="Personal access token" required error={errors.token?.message} description="Starts with github_pat_. Passwords are never accepted.">
            <Input type="password" autoComplete="off" spellCheck={false} placeholder="github_pat_…" leading={<KeyRound />} {...register('token')} />
          </FormField>
          <div className="flex items-center gap-2">
            <Button type="submit" loading={isSubmitting}>
              <Plug /> {replacing ? 'Save new token' : 'Connect GitHub'}
            </Button>
            {replacing && (
              <Button type="button" variant="ghost" onClick={onDone}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function AccountCard({ connection, canManage, onReplace, onDisconnect }: { connection: GithubAccountDto; canManage: boolean; onReplace: () => void; onDisconnect: () => void }) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-4 p-5">
        <Avatar name={connection.login} src={connection.avatarUrl} size="lg" />
        <div className="min-w-0 flex-1">
          <a href={`https://github.com/${connection.login}`} target="_blank" rel="noreferrer" className="font-medium hover:underline">
            @{connection.login}
          </a>
          <div className="text-sm text-muted-foreground" title={formatDateTime(connection.connectedAt)}>
            Connected {formatRelative(connection.connectedAt)}
            {connection.connectedBy ? ` by ${connection.connectedBy}` : ''}
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onReplace}>
              <KeyRound /> Replace token
            </Button>
            <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={onDisconnect}>
              <Unplug /> Disconnect
            </Button>
          </div>
        )}
        {connection.lastError && (
          <Alert variant="danger" title="Last error" className="w-full">
            {connection.lastError}
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

function LinkedRepositoriesCard({ canManage, onLink }: { canManage: boolean; onLink: () => void }) {
  const links = useGithubLinks();
  const unlink = useUnlinkRepository();
  const [pending, setPending] = useState<RepositoryLinkDto | null>(null);

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle>Linked repositories</CardTitle>
        <CardDescription>Each repository feeds one project. Task keys in commits, pull requests and branch names link them to tasks.</CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable
          label="Linked repositories"
          data={links.data}
          loading={links.isLoading}
          error={links.error}
          onRetry={() => void links.refetch()}
          getRowId={(l) => l.id}
          emptyState={
            <EmptyState
              compact
              icon={FolderGit2}
              title="No repositories linked yet"
              description="Link a repository to a project to start seeing commits, pull requests and CI runs."
              action={
                canManage ? (
                  <Button size="sm" onClick={onLink}>
                    <Plus /> Link repository
                  </Button>
                ) : undefined
              }
            />
          }
          columns={[
            {
              id: 'repo',
              header: 'Repository',
              cell: (l) => (
                <a href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium hover:underline">
                  <FolderGit2 className="size-4 text-muted-foreground" /> {l.repoFullName}
                </a>
              ),
            },
            {
              id: 'project',
              header: 'Project',
              cell: (l) => (
                <Link to={`/projects/${l.project.id}`} className="inline-flex items-center gap-1.5 hover:underline">
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{l.project.code}</span>
                  <span className="truncate">{l.project.name}</span>
                </Link>
              ),
            },
            {
              id: 'webhook',
              header: 'Webhook',
              hideOnMobile: true,
              cell: (l) =>
                !l.webhookSecretSet ? (
                  <Badge variant="warning">Secret missing</Badge>
                ) : l.lastDelivery ? (
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground" title={formatDateTime(l.lastDelivery.at)}>
                    <DeliveryBadge event={l.lastDelivery} /> {formatRelative(l.lastDelivery.at)}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">Waiting for the first delivery</span>
                ),
            },
            ...(canManage
              ? [
                  {
                    id: 'actions',
                    header: <span className="sr-only">Actions</span>,
                    align: 'right' as const,
                    cell: (l: RepositoryLinkDto) => (
                      <Button size="sm" variant="ghost" onClick={() => setPending(l)}>
                        <Unlink /> Unlink
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </CardContent>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        destructive
        title={`Unlink ${pending?.repoFullName ?? 'repository'}?`}
        description="Elqyra removes the webhook it created on GitHub (best effort) and stops receiving events. Commits and pull requests already linked stay on tasks."
        confirmLabel="Unlink"
        onConfirm={async () => {
          if (!pending) return;
          try {
            await unlink.mutateAsync({ projectId: pending.project.id, linkId: pending.id });
            toast.success(`${pending.repoFullName} unlinked`);
          } catch (e) {
            toast.error("Couldn't unlink the repository", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
    </Card>
  );
}

function DeliveriesCard() {
  const events = useGithubEvents(25);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent webhook deliveries</CardTitle>
        <CardDescription>The latest events GitHub sent to Elqyra. Redeliver failed ones from the repository's webhook settings in GitHub.</CardDescription>
      </CardHeader>
      <CardContent>
        {events.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : events.error ? (
          <ErrorState error={events.error} onRetry={() => void events.refetch()} compact />
        ) : !events.data?.length ? (
          <EmptyState compact icon={Webhook} title="No deliveries yet" description="After you link a repository GitHub sends a ping, then every push, pull request and workflow run." />
        ) : (
          <ul className="divide-y">
            {events.data.map((e) => (
              <li key={e.id} className="flex items-start gap-3 py-2.5">
                <DeliveryBadge event={e} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">
                    <span className="font-mono text-xs">{e.eventType ?? 'unknown'}</span>
                    {e.repoFullName && <span className="text-muted-foreground"> · {e.repoFullName}</span>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground" title={e.summary ?? e.error ?? undefined}>
                    {e.status === 'FAILED' && e.error ? e.error : (e.summary ?? e.error ?? '—')}
                  </div>
                </div>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={e.receivedAt} title={formatDateTime(e.receivedAt)}>
                  {formatRelative(e.receivedAt)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function CapabilitiesCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          What it does <BetaBadge />
        </CardTitle>
        <CardDescription>Keep working in GitHub — Elqyra shows the activity where your team plans.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <ul className="space-y-2">
          {[
            'Links each repository to an Elqyra project',
            'Commits that mention a task key (e.g. WEB-12) appear on that task',
            'Pull requests link by key in the title, description or branch name and show open / merged / closed',
            'GitHub Actions runs show as build status on the project',
            'Every delivery is verified with an HMAC-SHA256 signature',
          ].map((s) => (
            <li key={s} className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" /> <span>{s}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Not included yet</h4>
          <ul className="space-y-2 text-muted-foreground">
            {[
              'Elqyra never pushes code, merges or triggers deployments',
              'History from before the webhook was added is not imported',
              'GitHub issues and review comments are not synced',
              'Sign-in with a GitHub App is planned; a token is used today',
            ].map((s) => (
              <li key={s} className="flex gap-2">
                <CircleMinus className="mt-0.5 size-4 shrink-0" /> <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-1.5 rounded-lg border bg-subtle p-3">
          <h4 className="flex items-center gap-1.5 font-medium">
            <ShieldCheck className="size-4 text-success" /> Security
          </h4>
          <p className="text-muted-foreground">
            The token is encrypted per company (AES-256-GCM) and never displayed again. Disconnecting deletes it and every webhook secret. Only people with integration
            permissions can connect or link repositories, and every change is in the audit log.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
