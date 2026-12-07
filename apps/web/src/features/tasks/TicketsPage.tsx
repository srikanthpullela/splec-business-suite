import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Bug, Plus, Search } from 'lucide-react';
import { OPEN_TASK_STATUSES } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { useProjectOptions } from '@/features/projects/api';
import { useTasks } from './api';
import { TaskDrawer, useTaskDrawer } from './components/TaskDrawer';
import { TaskFormDialog } from './components/TaskFormDialog';
import { TaskTable } from './components/TaskTable';
import { priorityOptions, severityOptions, statusOptions } from './components/meta';

const TICKET_TYPES = 'BUG,SUPPORT';
const OPEN = OPEN_TASK_STATUSES.join(',');

export default function TicketsPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const { params, filter, setFilter, setPage, setPageSize, setSort, setSearch, update } = useListParams({ sort: '-priority' });
  const drawer = useTaskDrawer();
  const projects = useProjectOptions();
  const [search, setSearchText] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search.trim(), 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const statusFilter = filter('status') ?? 'open';
  const kind = filter('kind');
  const query = useMemo(
    () => ({
      type: kind ?? TICKET_TYPES,
      projectId: filter('project'),
      severity: filter('severity'),
      priority: filter('priority'),
      status: statusFilter === 'open' ? OPEN : statusFilter === 'all' ? undefined : statusFilter,
      q: params.q,
      page: params.page,
      pageSize: params.pageSize,
      sort: params.sort,
    }),
    [kind, filter, statusFilter, params],
  );
  const tickets = useTasks(query);
  const severe = useTasks({ type: 'BUG', severity: 'BLOCKER,CRITICAL', status: OPEN, projectId: filter('project'), page: 1, pageSize: 1 });
  const createOpen = sp.get('new') === '1';
  const setCreateOpen = (open: boolean) =>
    setSp((p) => {
      const n = new URLSearchParams(p);
      if (open) n.set('new', '1');
      else n.delete('new');
      return n;
    });

  return (
    <>
      <PageHeader
        title="Tickets"
        description="Bugs and support requests across your projects."
        meta={!!severe.data?.total && <Badge variant="danger" dot>{severe.data.total} open blocker/critical</Badge>}
        actions={
          can('tasks.create') && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus /> Report a bug
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <Input leading={<Search className="size-4" />} placeholder="Search title or key…" value={search} onChange={(e) => setSearchText(e.target.value)} className="lg:w-64" aria-label="Search tickets" />
        <Select
          className="lg:w-36"
          value={kind ?? ''}
          onChange={(e) => setFilter('kind', e.target.value || undefined)}
          aria-label="Ticket type"
          options={[
            { value: '', label: 'Bugs & support' },
            { value: 'BUG', label: 'Bugs' },
            { value: 'SUPPORT', label: 'Support' },
          ]}
        />
        <Select className="lg:w-52" value={filter('project') ?? ''} onChange={(e) => setFilter('project', e.target.value || undefined)} placeholder="All projects" options={(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} aria-label="Project" />
        <Select
          className="lg:w-36"
          value={statusFilter}
          onChange={(e) => setFilter('status', e.target.value === 'open' ? undefined : e.target.value)}
          aria-label="Status"
          options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All statuses' }, ...statusOptions]}
        />
        <Select className="lg:w-36" value={filter('severity') ?? ''} onChange={(e) => setFilter('severity', e.target.value || undefined)} placeholder="Any severity" options={severityOptions} aria-label="Severity" />
        <Select className="lg:w-36" value={filter('priority') ?? ''} onChange={(e) => setFilter('priority', e.target.value || undefined)} placeholder="Any priority" options={priorityOptions} aria-label="Priority" />
        {(params.q || kind || filter('project') || filter('severity') || filter('priority') || filter('status')) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchText('');
              update({ q: undefined, kind: undefined, project: undefined, severity: undefined, priority: undefined, status: undefined });
            }}
          >
            Clear
          </Button>
        )}
      </div>
      <TaskTable
        label="Tickets"
        columns={['key', 'title', 'project', 'severity', 'priority', 'status', 'environment', 'assignee', 'createdAt']}
        data={tickets.data}
        loading={tickets.isLoading || tickets.isFetching}
        error={tickets.error}
        onRetry={() => void tickets.refetch()}
        onOpenTask={drawer.open}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={
          <EmptyState
            icon={Bug}
            title={statusFilter === 'open' ? 'No open tickets' : 'No tickets match'}
            description={statusFilter === 'open' ? 'Nothing broken right now. Nice.' : 'Try different filters.'}
            action={
              can('tasks.create') && (
                <Button variant="outline" onClick={() => setCreateOpen(true)}>
                  <Plus /> Report a bug
                </Button>
              )
            }
          />
        }
      />
      <TaskFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        mode="bug"
        projectId={filter('project')}
        onCreated={(t) =>
          setSp((p) => {
            const n = new URLSearchParams(p);
            n.delete('new');
            n.set('task', t.id);
            return n;
          })
        }
      />
      <TaskDrawer />
    </>
  );
}
