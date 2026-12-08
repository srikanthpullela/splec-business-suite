import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowRight, CircleCheck, CircleMinus, CloudDownload, ExternalLink, FolderKanban, KeyRound, Plug, RefreshCw, ShieldCheck, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import { INTEGRATION_PROVIDER_BY_KEY, JIRA_API_TOKEN_URL, jiraConnectSchema, type JiraAccountDto, type JiraImportResultDto, type JiraSyncResultDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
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
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatDateTime, formatNumber, formatRelative } from '@/lib/utils';
import { useProjectOptions } from '@/features/projects/api';
import { ProviderTile } from '../ProviderTile';
import { useDisconnectConnection } from '../github/api';
import { BetaBadge } from '../github/components';
import { useConnectJira, useJiraImport, useJiraImports, useJiraProjects, useJiraStatus, useJiraSync } from './api';

type ConnectIn = z.input<typeof jiraConnectSchema>;
type ConnectOut = z.output<typeof jiraConnectSchema>;

const PROVIDER = INTEGRATION_PROVIDER_BY_KEY.jira;

function syncSummary(r: Pick<JiraSyncResultDto, 'created' | 'updated' | 'skipped'>) {
  return `${formatNumber(r.created)} created · ${formatNumber(r.updated)} updated · ${formatNumber(r.skipped)} unchanged`;
}

export default function JiraIntegrationPage() {
  useBreadcrumb('Atlassian Jira');
  const { can } = useAuth();
  const canManage = can('integrations.manage');
  const status = useJiraStatus();
  const sync = useJiraSync();
  const disconnect = useDisconnectConnection();
  const [editing, setEditing] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const connection = status.data?.connection ?? null;

  const runSync = () =>
    sync.mutate(undefined, {
      onSuccess: (r) => {
        const failed = r.projects.filter((p) => p.error);
        if (!r.projects.length) toast.info('Nothing to sync yet', { description: 'Import a Jira project first.' });
        else if (failed.length) toast.warning(`Sync finished with ${failed.length} error${failed.length === 1 ? '' : 's'}`, { description: failed[0]!.error ?? undefined });
        else toast.success('Jira synced', { description: syncSummary(r) });
      },
      onError: (e) => toast.error("Couldn't sync Jira", { description: apiErrorMessage(e) }),
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <ProviderTile name={PROVIDER?.name ?? 'Atlassian Jira'} color={PROVIDER?.color ?? '#2563eb'} size="sm" /> Atlassian Jira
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
        description="Bring Jira Cloud projects and issues into Elqyra. Keep working in Jira — re-sync any time without creating duplicates."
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
                <ConnectionCard
                  connection={connection}
                  canManage={canManage}
                  canSync={(status.data?.importedProjectCount ?? 0) > 0}
                  syncing={sync.isPending}
                  onSync={runSync}
                  onEdit={() => setEditing((v) => !v)}
                  onDisconnect={() => setConfirmDisconnect(true)}
                />
                {editing && canManage && <ConnectCard initialSite={connection.siteUrl} onDone={() => setEditing(false)} />}
                {canManage && <ImportCard />}
                <ImportedProjectsCard />
              </>
            ) : canManage ? (
              <ConnectCard />
            ) : (
              <Alert variant="info" title="Jira isn't connected">
                Ask a company admin with integration permissions to connect Jira Cloud.
              </Alert>
            )}
          </div>
          <aside className="space-y-6">
            <AboutCard />
          </aside>
        </div>
      )}

      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        destructive
        title="Disconnect Jira?"
        description="Elqyra deletes the stored API token. Imported projects and tasks stay in Elqyra with their links to Jira issues, but nothing syncs until you connect again. Revoke the token at id.atlassian.com as well."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          if (!connection) return;
          try {
            await disconnect.mutateAsync(connection.id);
            setEditing(false);
            toast.success('Jira disconnected');
          } catch (e) {
            toast.error("Couldn't disconnect Jira", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
    </div>
  );
}

function ConnectCard({ initialSite, onDone }: { initialSite?: string; onDone?: () => void }) {
  const connect = useConnectJira();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ConnectIn, unknown, ConnectOut>({ resolver: zodResolver(jiraConnectSchema), defaultValues: { siteUrl: initialSite ?? '', email: '', apiToken: '' } });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const res = await connect.mutateAsync(values);
      reset({ siteUrl: values.siteUrl, email: '', apiToken: '' });
      toast.success(res.message);
      onDone?.();
    } catch (e) {
      if (!applyApiErrors(e, setError)) setError('apiToken', { type: 'server', message: apiErrorMessage(e) });
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{onDone ? 'Update Jira credentials' : 'Connect Jira Cloud'}</CardTitle>
        <CardDescription>Elqyra signs in with your Atlassian email and an API token, checks them with Jira, and stores them encrypted for your company only.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <FormField label="Jira site URL" required error={errors.siteUrl?.message} description="Your Jira Cloud address. Only https://…atlassian.net sites are accepted.">
            <Input {...register('siteUrl')} placeholder="https://your-company.atlassian.net" autoComplete="url" inputMode="url" spellCheck={false} />
          </FormField>
          <FormField label="Atlassian account email" required error={errors.email?.message}>
            <Input {...register('email')} type="email" placeholder="you@company.com" autoComplete="email" />
          </FormField>
          <FormField
            label="API token"
            required
            error={errors.apiToken?.message}
            description={
              <>
                Create one at{' '}
                <a href={JIRA_API_TOKEN_URL} target="_blank" rel="noreferrer" className="font-medium underline">
                  id.atlassian.com → Security → API tokens <ExternalLink className="inline size-3" />
                </a>
                . Tokens can be revoked there at any time.
              </>
            }
          >
            <Input {...register('apiToken')} type="password" autoComplete="off" spellCheck={false} leading={<KeyRound />} placeholder="Paste the API token" />
          </FormField>
          <Alert variant="info">Your Atlassian password is never accepted or stored — only a revocable API token.</Alert>
          <div className="flex items-center gap-2">
            <Button type="submit" loading={isSubmitting}>
              <Plug /> {onDone ? 'Save credentials' : 'Connect Jira'}
            </Button>
            {onDone && (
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

function ConnectionCard({
  connection,
  canManage,
  canSync,
  syncing,
  onSync,
  onEdit,
  onDisconnect,
}: {
  connection: JiraAccountDto;
  canManage: boolean;
  canSync: boolean;
  syncing: boolean;
  onSync: () => void;
  onEdit: () => void;
  onDisconnect: () => void;
}) {
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1 space-y-1">
            <a href={connection.siteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium hover:underline">
              {connection.siteUrl.replace(/^https:\/\//, '')} <ExternalLink className="size-3.5 text-muted-foreground" />
            </a>
            <div className="text-sm text-muted-foreground">
              Signed in as {connection.accountName ?? 'unknown account'} · connected {formatRelative(connection.connectedAt)}
              {connection.connectedBy ? ` by ${connection.connectedBy}` : ''}
            </div>
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={onSync} loading={syncing} disabled={!canSync} title={canSync ? undefined : 'Import a Jira project first'}>
                <RefreshCw /> Sync now
              </Button>
              <Button size="sm" variant="outline" onClick={onEdit}>
                <KeyRound /> Update token
              </Button>
              <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={onDisconnect}>
                <Unplug /> Disconnect
              </Button>
            </div>
          )}
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-lg bg-subtle px-3 py-2">
            <dt className="text-xs text-muted-foreground">Last sync</dt>
            <dd className="font-medium" title={connection.lastSyncAt ? formatDateTime(connection.lastSyncAt) : undefined}>
              {connection.lastSyncAt ? formatRelative(connection.lastSyncAt) : 'Never'}
            </dd>
          </div>
          <div className="rounded-lg bg-subtle px-3 py-2">
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd className={cn('font-medium', connection.status === 'ERROR' && 'text-destructive')}>{connection.status === 'ERROR' ? 'Last sync failed' : 'Healthy'}</dd>
          </div>
        </dl>
        {connection.lastError && (
          <Alert variant="danger" title="Last error">
            {connection.lastError}
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

function ChoiceCard({ checked, disabled, onSelect, title, children }: { checked: boolean; disabled?: boolean; onSelect: () => void; title: string; children?: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex w-full flex-col gap-1 rounded-lg border p-3 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60',
        checked ? 'border-primary bg-primary-soft/40' : 'border-border hover:bg-subtle',
      )}
    >
      <span className="flex items-center gap-2 font-medium">
        <span aria-hidden className={cn('flex size-4 items-center justify-center rounded-full border', checked ? 'border-primary' : 'border-muted-foreground/50')}>
          {checked && <span className="size-2 rounded-full bg-primary" />}
        </span>
        {title}
      </span>
      {children && <span className="pl-6 text-xs text-muted-foreground">{children}</span>}
    </button>
  );
}

function ImportCard() {
  const { can } = useAuth();
  const canCreate = can('projects.create');
  const jiraProjects = useJiraProjects();
  const elqyraProjects = useProjectOptions();
  const importer = useJiraImport();
  const [jiraKey, setJiraKey] = useState('');
  const [mode, setMode] = useState<'new' | 'existing'>(canCreate ? 'new' : 'existing');
  const [target, setTarget] = useState('');
  const [result, setResult] = useState<JiraImportResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = jiraProjects.data?.find((p) => p.key === jiraKey) ?? null;
  const importedInto = selected?.importedInto ?? null;

  useEffect(() => {
    setError(null);
  }, [jiraKey, mode, target]);

  const canSubmit = !!selected && (importedInto || mode === 'new' || !!target);
  const submit = async () => {
    if (!selected) return;
    setResult(null);
    try {
      const res = await importer.mutateAsync({ jiraProjectKey: selected.key, targetProjectId: importedInto ? importedInto.id : mode === 'existing' ? target : null });
      setResult(res);
      toast.success(`Imported ${res.jiraProjectKey} into ${res.projectCode}`, { description: syncSummary(res) });
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Import a Jira project</CardTitle>
        <CardDescription>Issues become tasks; each one stays linked to its Jira issue, so importing again updates instead of duplicating.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {jiraProjects.error ? (
          <ErrorState error={jiraProjects.error} onRetry={() => void jiraProjects.refetch()} compact title="Couldn't load projects from Jira" />
        ) : (
          <FormField label="1. Jira project" required>
            {jiraProjects.isLoading ? (
              <Skeleton className="h-9 w-full" />
            ) : (
              <Select
                value={jiraKey}
                onChange={(e) => {
                  setJiraKey(e.target.value);
                  setResult(null);
                }}
                placeholder={jiraProjects.data?.length ? 'Choose a Jira project' : 'No projects visible to this Jira account'}
                options={(jiraProjects.data ?? []).map((p) => ({
                  value: p.key,
                  label: `${p.key} · ${p.name}${p.importedInto ? ` — imported into ${p.importedInto.code}` : ''}`,
                }))}
                aria-label="Jira project"
              />
            )}
          </FormField>
        )}

        {selected && (
          <div className="space-y-2">
            <div className="text-sm font-medium">2. Destination in Elqyra</div>
            {importedInto ? (
              <Alert variant="info" title={`Already imported into ${importedInto.code} · ${importedInto.name}`}>
                Importing again updates those tasks (title, status, priority, due date) and adds new issues — nothing is duplicated.
              </Alert>
            ) : (
              <div role="radiogroup" aria-label="Destination" className="grid gap-2 sm:grid-cols-2">
                <ChoiceCard checked={mode === 'new'} disabled={!canCreate} onSelect={() => setMode('new')} title="Create a new Elqyra project">
                  {canCreate ? `Named "${selected.name}", code ${selected.key.replace(/[^A-Z0-9]/g, '').slice(0, 10)} when available.` : 'Requires permission to create projects.'}
                </ChoiceCard>
                <ChoiceCard checked={mode === 'existing'} onSelect={() => setMode('existing')} title="Import into an existing project">
                  Tasks get that project's keys.
                </ChoiceCard>
              </div>
            )}
            {!importedInto && mode === 'existing' && (
              <Select
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder={elqyraProjects.isLoading ? 'Loading projects…' : 'Choose an Elqyra project'}
                options={(elqyraProjects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                aria-label="Elqyra project"
              />
            )}
          </div>
        )}

        {error && <Alert variant="danger">{error}</Alert>}

        {result && (
          <div className="space-y-3 rounded-lg border bg-subtle p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <CircleCheck className="size-4 text-success" /> {result.jiraProjectKey} → {result.projectCode} · {result.projectName}
                {result.createdProject && <Badge variant="neutral">New project</Badge>}
              </div>
              <Button asChild size="sm" variant="outline">
                <Link to={`/projects/${result.projectId}`}>
                  Open project <ArrowRight />
                </Link>
              </Button>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {(
                [
                  ['Created', result.created],
                  ['Updated', result.updated],
                  ['Unchanged', result.skipped],
                ] as const
              ).map(([label, n]) => (
                <div key={label} className="rounded-lg bg-card px-2 py-2">
                  <dd className="text-lg font-semibold tabular-nums">{formatNumber(n)}</dd>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                </div>
              ))}
            </dl>
            {result.truncated && (
              <Alert variant="warning">This run stopped at 5,000 issues. Click Sync now (or import again) to continue from where it stopped — nothing is duplicated.</Alert>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void submit()} loading={importer.isPending} disabled={!canSubmit}>
            <CloudDownload /> {importedInto ? 'Import again' : 'Import issues'}
          </Button>
          {importer.isPending && <span className="text-xs text-muted-foreground">Importing… large projects can take a minute.</span>}
        </div>
      </CardContent>
    </Card>
  );
}

function ImportedProjectsCard() {
  const imports = useJiraImports();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Imported projects</CardTitle>
        <CardDescription>Sync now refreshes all of them, reading only issues changed since their last sync.</CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable
          label="Imported Jira projects"
          data={imports.data}
          loading={imports.isLoading}
          error={imports.error}
          onRetry={() => void imports.refetch()}
          getRowId={(i) => `${i.jiraProjectId}-${i.project.id}`}
          emptyState={<EmptyState compact icon={FolderKanban} title="Nothing imported yet" description="Choose a Jira project above to bring its issues into Elqyra." />}
          columns={[
            {
              id: 'jira',
              header: 'Jira project',
              cell: (i) =>
                i.url ? (
                  <a href={i.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium hover:underline">
                    {i.jiraProjectKey} · {i.jiraProjectName} <ExternalLink className="size-3 text-muted-foreground" />
                  </a>
                ) : (
                  <span className="font-medium">
                    {i.jiraProjectKey} · {i.jiraProjectName}
                  </span>
                ),
            },
            {
              id: 'project',
              header: 'Elqyra project',
              cell: (i) => (
                <Link to={`/projects/${i.project.id}`} className="inline-flex items-center gap-1.5 hover:underline">
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{i.project.code}</span>
                  <span className="truncate">{i.project.name}</span>
                </Link>
              ),
            },
            { id: 'issues', header: 'Linked issues', align: 'right', cell: (i) => <span className="tabular-nums">{formatNumber(i.issueCount)}</span> },
            {
              id: 'synced',
              header: 'Last synced',
              hideOnMobile: true,
              cell: (i) =>
                i.incomplete ? (
                  <Badge variant="warning" title="Large project: Sync now continues the import where the last run stopped">
                    Partially imported
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground" title={i.lastSyncedAt ? formatDateTime(i.lastSyncedAt) : undefined}>
                    {i.lastSyncedAt ? formatRelative(i.lastSyncedAt) : 'Not completed yet'}
                  </span>
                ),
            },
          ]}
        />
      </CardContent>
    </Card>
  );
}

const MAPPING: [string, string][] = [
  ['Status: To Do / In Progress / Done', 'To do / In progress / Done (by status category)'],
  ['Bug · Story · Epic', 'Bug · Story · Epic'],
  ['Task · Sub-task · other types', 'Task'],
  ['Priority Highest … Lowest', 'Highest … Lowest'],
  ['Epic parent · sub-task parent', 'Epic link · subtask of'],
  ['Assignee', 'Active member with the same email, if Jira shares it'],
];

function AboutCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          What it does <BetaBadge />
        </CardTitle>
        <CardDescription>A one-way import from Jira Cloud that you can re-run safely.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <ul className="space-y-2">
          {[
            'Imports Jira projects and their issues as Elqyra projects and tasks',
            'Re-import or Sync updates tasks in place — issues are never duplicated',
            'Sync reads only issues changed since the last sync',
            'Each task links back to its Jira issue',
          ].map((s) => (
            <li key={s} className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" /> <span>{s}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">How issues map</h4>
          <dl className="divide-y rounded-lg border">
            {MAPPING.map(([from, to]) => (
              <div key={from} className="grid grid-cols-2 gap-2 px-3 py-2 text-xs">
                <dt className="text-muted-foreground">{from}</dt>
                <dd>{to}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Not included yet</h4>
          <ul className="space-y-2 text-muted-foreground">
            {[
              'Changes made in Elqyra are not written back to Jira',
              'Comments, attachments, sprints and custom fields are not imported',
              'Sync runs when you click Sync now — there is no background schedule yet',
              'Large projects import 5,000 issues per run; Sync continues where the last run stopped',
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
            The API token is encrypted per company (AES-256-GCM) and never displayed again. Passwords are never accepted. Disconnecting deletes the token; imported
            projects and tasks stay. Every connection, import and sync is recorded in the audit log.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
