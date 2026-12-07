import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FolderKanban, Plus, Rocket, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { cn, formatDate } from '@/lib/utils';
import { useProjectOptions } from '@/features/projects/api';
import { useReleases } from './api';
import { CreateReleaseDialog } from './components/ReleaseDialogs';
import { ProjectSelect, ReleaseProgress, ReleaseStatusBadge, TargetDate } from './components/shared';

const STATUS_FILTERS = [
  { key: 'open', label: 'Unreleased', status: 'PLANNED,IN_PROGRESS', sort: 'targetDate' },
  { key: 'released', label: 'Released', status: 'RELEASED', sort: '-releasedAt' },
  { key: 'cancelled', label: 'Cancelled', status: 'CANCELLED', sort: '-createdAt' },
  { key: 'all', label: 'All', status: undefined, sort: '-createdAt' },
] as const;

export default function ReleasesPage() {
  const { can } = useAuth();
  const canManage = can('releases.manage');
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const projects = useProjectOptions();
  const { params, setPage, setPageSize, setSearch, setSort, filter, setFilter } = useListParams({
    pageSize: 20,
  });
  const projectId = filter('projectId') ?? '';
  const statusKey = STATUS_FILTERS.find((f) => f.key === filter('show'))?.key ?? 'open';
  const statusFilter = STATUS_FILTERS.find((f) => f.key === statusKey)!;
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search.trim(), 300);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (debounced !== (params.q ?? '')) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  // ⌘K quick-create: /releases?new=1
  useEffect(() => {
    if (sp.get('new') !== '1') return;
    if (canManage) setCreating(true);
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('new');
        return n;
      },
      { replace: true },
    );
  }, [sp, setSp, canManage]);

  const q = useReleases({
    ...params,
    projectId: projectId || undefined,
    status: statusFilter.status,
    sort: params.sort ?? statusFilter.sort,
  });
  const showProject = !projectId;

  return (
    <>
      <PageHeader
        title="Releases"
        description="Version the work you ship, track progress to the target date and publish changelogs."
        actions={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New release
            </Button>
          )
        }
      />
      {projects.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : !projects.data?.length ? (
        <Card>
          <EmptyState
            icon={FolderKanban}
            title="No projects yet"
            description="Releases belong to a project. Create a project to start versioning its work."
            action={
              can('projects.create') && (
                <Button asChild>
                  <Link to="/projects?new=1">
                    <Plus /> New project
                  </Link>
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
            <ProjectSelect
              projects={projects.data}
              value={projectId}
              onChange={(id) => setFilter('projectId', id || undefined)}
              allowAll
            />
            <Input
              leading={<Search />}
              value={search}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search name or version"
              aria-label="Search releases"
              className="lg:w-64"
            />
            <div
              className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 lg:ml-auto"
              role="group"
              aria-label="Release status"
            >
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={statusKey === f.key}
                  onClick={() => {
                    setFilter('show', f.key === 'open' ? undefined : f.key);
                    setSort(undefined);
                  }}
                  className={cn(
                    'h-7 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                    statusKey === f.key && 'bg-background text-foreground shadow-sm',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <DataTable
            label="Releases"
            data={q.data}
            loading={q.isLoading || q.isFetching}
            error={q.error}
            onRetry={() => void q.refetch()}
            getRowId={(r) => r.id}
            onRowClick={(r) => navigate(`/releases/${r.id}`)}
            sort={params.sort ?? statusFilter.sort}
            onSortChange={setSort}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            emptyState={
              <EmptyState
                icon={Rocket}
                title={
                  params.q
                    ? 'No matching releases'
                    : statusKey === 'open'
                      ? 'No upcoming releases'
                      : 'No releases here'
                }
                description={
                  statusKey === 'open' && !params.q
                    ? 'Create a release to group the work you plan to ship together.'
                    : undefined
                }
                action={
                  canManage &&
                  statusKey === 'open' &&
                  !params.q && (
                    <Button onClick={() => setCreating(true)}>
                      <Plus /> New release
                    </Button>
                  )
                }
              />
            }
            columns={[
              {
                id: 'name',
                header: 'Release',
                sortable: true,
                cell: (r) => (
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium">{r.name}</span>
                      {r.version && (
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                          {r.version}
                        </span>
                      )}
                    </span>
                    {(showProject || r.description) && (
                      <span className="truncate text-xs text-muted-foreground">
                        {[showProject ? `${r.project.code} · ${r.project.name}` : null, r.description]
                          .filter(Boolean)
                          .join(' — ')}
                      </span>
                    )}
                  </span>
                ),
              },
              {
                id: 'status',
                header: 'Status',
                sortable: true,
                cell: (r) => <ReleaseStatusBadge status={r.status} />,
              },
              {
                id: 'targetDate',
                header: 'Target',
                sortable: true,
                hideOnMobile: true,
                cell: (r) => <TargetDate release={r} />,
              },
              {
                id: 'progress',
                header: 'Progress',
                className: 'w-48',
                cell: (r) => <ReleaseProgress release={r} />,
              },
              {
                id: 'releasedAt',
                header: 'Released',
                sortable: true,
                hideOnMobile: true,
                cell: (r) => (
                  <span className="whitespace-nowrap text-sm text-muted-foreground">
                    {r.releasedAt ? formatDate(r.releasedAt) : '—'}
                  </span>
                ),
              },
            ]}
          />
        </>
      )}
      <CreateReleaseDialog
        open={creating}
        onOpenChange={setCreating}
        projectId={projectId || undefined}
        onCreated={(r) => navigate(`/releases/${r.id}`)}
      />
    </>
  );
}
