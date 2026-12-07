import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CalendarDays, FolderKanban, LayoutGrid, List, Plus, Search } from 'lucide-react';
import { PROJECT_STATUSES, enumLabel, type ProjectDto, type ProjectStatus } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { StatusBadge, statusVariant, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, Pagination } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { useClientOptions, useProjectSummary, useProjects } from './api';
import { ProjectFormDialog } from './components/ProjectFormDialog';
import { HealthBadge, ProgressBar } from './components/shared';

type View = 'cards' | 'list';

export default function ProjectsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const view: View = sp.get('view') === 'list' ? 'list' : 'cards';
  const { params, filter, setFilter, setPage, setPageSize, setSort, setSearch, update } = useListParams({ pageSize: 24 });
  const status = filter('status');
  const clientId = filter('clientId');
  const managerId = filter('managerId');
  const [search, setSearchText] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const query = useMemo(() => ({ ...params, status, clientId, managerId }), [params, status, clientId, managerId]);
  const projects = useProjects(query);
  const summary = useProjectSummary();
  const clients = useClientOptions();
  const createOpen = sp.get('new') === '1';
  const setCreateOpen = (open: boolean) =>
    setSp((p) => {
      const n = new URLSearchParams(p);
      if (open) n.set('new', '1');
      else n.delete('new');
      return n;
    });
  const filtered = !!(status || clientId || managerId || params.q);

  return (
    <>
      <PageHeader
        title="Projects"
        description="Plan, staff and deliver client and internal projects."
        actions={
          can('projects.create') && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus /> New project
            </Button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        <StatusChip label="All" count={summary.data?.total} active={!status} onClick={() => setFilter('status', undefined)} />
        {PROJECT_STATUSES.filter((s) => (summary.data?.byStatus[s] ?? 0) > 0 || s === status).map((s) => (
          <StatusChip key={s} status={s} label={enumLabel(s)} count={summary.data?.byStatus[s]} active={status === s} onClick={() => setFilter('status', status === s ? undefined : s)} />
        ))}
        {!!summary.data?.overdue && <span className="ml-auto self-center text-xs font-medium text-destructive">{summary.data.overdue} past due date</span>}
      </div>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input leading={<Search className="size-4" />} placeholder="Search name, code or client…" value={search} onChange={(e) => setSearchText(e.target.value)} className="sm:max-w-xs" aria-label="Search projects" />
        <Select className="sm:w-44" value={status ?? ''} onChange={(e) => setFilter('status', e.target.value || undefined)} placeholder="All statuses" options={enumOptions(PROJECT_STATUSES, enumLabel)} aria-label="Status" />
        {!clients.unavailable && (
          <Select className="sm:w-48" value={clientId ?? ''} onChange={(e) => setFilter('clientId', e.target.value || undefined)} placeholder="All clients" options={clients.options.map((c) => ({ value: c.id, label: c.name }))} aria-label="Client" />
        )}
        <Select
          className="sm:w-44"
          value={managerId ?? ''}
          onChange={(e) => setFilter('managerId', e.target.value || undefined)}
          options={[
            { value: '', label: 'Any manager' },
            { value: 'me', label: 'Managed by me' },
          ]}
          aria-label="Manager"
        />
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchText('');
              update({ status: undefined, clientId: undefined, managerId: undefined, q: undefined });
            }}
          >
            Clear
          </Button>
        )}
        <Tabs value={view} onValueChange={(v) => update({ view: v === 'cards' ? undefined : v })} className="sm:ml-auto">
          <TabsList variant="pill" aria-label="View">
            <TabsTrigger value="cards" aria-label="Cards view">
              <LayoutGrid /> Cards
            </TabsTrigger>
            <TabsTrigger value="list" aria-label="List view">
              <List /> List
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {view === 'list' ? (
        <DataTable
          label="Projects"
          data={projects.data}
          loading={projects.isLoading || projects.isFetching}
          error={projects.error}
          onRetry={() => void projects.refetch()}
          getRowId={(p) => p.id}
          onRowClick={(p) => navigate(`/projects/${p.id}`)}
          sort={params.sort}
          onSortChange={setSort}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          pageSizeOptions={[12, 24, 48, 96]}
          emptyState={<Empty filtered={filtered} onCreate={can('projects.create') ? () => setCreateOpen(true) : undefined} />}
          columns={[
            {
              id: 'name',
              header: 'Project',
              sortable: true,
              cell: (p) => (
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{p.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                </span>
              ),
            },
            { id: 'client', header: 'Client', hideOnMobile: true, cell: (p) => <span className="text-muted-foreground">{p.client?.name ?? 'Internal'}</span> },
            { id: 'status', header: 'Status', sortable: true, cell: (p) => <StatusBadge status={p.status} /> },
            { id: 'health', header: 'Health', cell: (p) => <HealthBadge health={p.health} /> },
            {
              id: 'progress',
              header: 'Progress',
              hideOnMobile: true,
              className: 'w-40',
              cell: (p) => (
                <span className="flex items-center gap-2">
                  <ProgressBar value={p.progress} className="w-20" />
                  <span className="text-xs tabular-nums text-muted-foreground">{p.progress}%</span>
                </span>
              ),
            },
            {
              id: 'manager',
              header: 'Manager',
              hideOnMobile: true,
              cell: (p) =>
                p.manager ? (
                  <span className="inline-flex items-center gap-2">
                    <Avatar name={p.manager.name} src={p.manager.avatarUrl} size="xs" />
                    <span className="truncate">{p.manager.name}</span>
                  </span>
                ) : (
                  '—'
                ),
            },
            { id: 'dueDate', header: 'Due', sortable: true, hideOnMobile: true, cell: (p) => <DueLabel project={p} /> },
            { id: 'budget', header: 'Budget', align: 'right', hideOnMobile: true, cell: (p) => (p.budget ? formatCurrency(p.budget, p.currency) : '—') },
          ]}
        />
      ) : (
        <CardsView
          loading={projects.isLoading}
          error={projects.error}
          onRetry={() => void projects.refetch()}
          items={projects.data?.items}
          empty={<Empty filtered={filtered} onCreate={can('projects.create') ? () => setCreateOpen(true) : undefined} />}
        />
      )}
      {view === 'cards' && projects.data && projects.data.total > projects.data.pageSize && (
        <div className="mt-4">
          <Pagination page={projects.data.page} pageSize={projects.data.pageSize} total={projects.data.total} onPageChange={setPage} onPageSizeChange={setPageSize} pageSizeOptions={[12, 24, 48, 96]} />
        </div>
      )}

      <ProjectFormDialog open={createOpen} onOpenChange={setCreateOpen} />
    </>
  );
}

const DOT: Record<BadgeVariant, string> = {
  default: 'bg-primary',
  primary: 'bg-primary',
  secondary: 'bg-secondary-foreground',
  outline: 'bg-foreground',
  neutral: 'bg-muted-foreground',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-destructive',
  info: 'bg-info',
};

function StatusChip({ label, count, active, status, onClick }: { label: string; count?: number; active: boolean; status?: ProjectStatus; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        active ? 'border-primary bg-primary-soft text-primary-soft-foreground' : 'bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {status && <span aria-hidden className={cn('size-1.5 rounded-full', DOT[statusVariant(status)])} />}
      {label}
      <span className="tabular-nums opacity-70">{count ?? '–'}</span>
    </button>
  );
}

function DueLabel({ project }: { project: ProjectDto }) {
  if (!project.dueDate) return <span className="text-muted-foreground">—</span>;
  const closed = project.status === 'COMPLETED' || project.status === 'CANCELLED';
  const overdue = !closed && project.dueDate < new Date().toISOString().slice(0, 10);
  return <span className={cn('whitespace-nowrap tabular-nums', overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>{formatDate(project.dueDate)}</span>;
}

function CardsView({ loading, error, onRetry, items, empty }: { loading: boolean; error: unknown; onRetry: () => void; items?: ProjectDto[]; empty: ReactNode }) {
  if (error && !items) return <ErrorState error={error} onRetry={onRetry} />;
  if (loading || !items)
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-48 rounded-xl" />
        ))}
      </div>
    );
  if (items.length === 0) return <Card>{empty}</Card>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((p) => (
        <ProjectCard key={p.id} project={p} />
      ))}
    </div>
  );
}

function ProjectCard({ project: p }: { project: ProjectDto }) {
  return (
    <Link to={`/projects/${p.id}`} className="group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="flex h-full flex-col gap-4 p-5 transition-shadow group-hover:shadow-md">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">{p.code}</span>
              <StatusBadge status={p.status} />
            </div>
            <h3 className="mt-2 truncate font-semibold leading-tight group-hover:text-primary">{p.name}</h3>
            <p className="truncate text-sm text-muted-foreground">{p.client?.name ?? 'Internal project'}</p>
          </div>
          <HealthBadge health={p.health} />
        </div>
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>
              {p.taskCounts.done}/{p.taskCounts.total} tasks
              {p.taskCounts.overdue > 0 && <span className="ml-1.5 font-medium text-destructive">· {p.taskCounts.overdue} overdue</span>}
            </span>
            <span className="tabular-nums">{p.progress}%</span>
          </div>
          <ProgressBar value={p.progress} tone={p.status === 'COMPLETED' ? 'success' : 'primary'} />
        </div>
        <div className="mt-auto flex items-center justify-between border-t pt-3 text-xs">
          {p.manager ? (
            <span className="inline-flex min-w-0 items-center gap-2">
              <Avatar name={p.manager.name} src={p.manager.avatarUrl} size="xs" />
              <span className="truncate text-muted-foreground">{p.manager.name}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">No manager</span>
          )}
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <CalendarDays className="size-3.5" />
            <DueLabel project={p} />
          </span>
        </div>
      </Card>
    </Link>
  );
}

function Empty({ filtered, onCreate }: { filtered: boolean; onCreate?: () => void }) {
  return filtered ? (
    <EmptyState icon={Search} title="No matching projects" description="Try a different search or clear the filters." />
  ) : (
    <EmptyState
      icon={FolderKanban}
      title="No projects yet"
      description="Create your first project to start planning milestones, tasks and the team."
      action={
        onCreate && (
          <Button onClick={onCreate}>
            <Plus /> New project
          </Button>
        )
      }
    />
  );
}
