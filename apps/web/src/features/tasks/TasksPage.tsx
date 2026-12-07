import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { SquareKanban, List, ListTodo, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { useMemberOptions, useProjectOptions } from '@/features/projects/api';
import { useTasks, type TaskFilters } from './api';
import { TaskBoard } from './components/TaskBoard';
import { TaskDrawer, useTaskDrawer } from './components/TaskDrawer';
import { TaskFormDialog } from './components/TaskFormDialog';
import { TaskTable } from './components/TaskTable';
import { priorityOptions, statusOptions, typeOptions } from './components/meta';

export default function TasksPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const { params, filter, setFilter, setPage, setPageSize, setSort, setSearch, update } = useListParams({ sort: '-updatedAt' });
  const view = sp.get('view') === 'board' ? 'board' : 'list';
  const drawer = useTaskDrawer();
  const projects = useProjectOptions();
  const members = useMemberOptions();
  const [search, setSearchText] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search.trim(), 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const filters: TaskFilters = useMemo(
    () => ({
      projectId: filter('project'),
      assigneeId: filter('assignee'),
      type: filter('type'),
      priority: filter('priority'),
      status: filter('status'),
      q: params.q,
    }),
    [filter, params.q],
  );
  const tasks = useTasks({ ...filters, page: params.page, pageSize: params.pageSize, sort: params.sort }, view === 'list');
  const createOpen = sp.get('new') === '1';
  const setCreateOpen = (open: boolean) =>
    setSp((p) => {
      const n = new URLSearchParams(p);
      if (open) n.set('new', '1');
      else n.delete('new');
      return n;
    });
  const filtered = Object.values(filters).some(Boolean);

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Every task, story and bug you can see, across all projects."
        actions={
          can('tasks.create') && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus /> New task
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <Input leading={<Search className="size-4" />} placeholder="Search title or key (e.g. WR-12)…" value={search} onChange={(e) => setSearchText(e.target.value)} className="lg:w-72" aria-label="Search tasks" />
        <Select className="lg:w-52" value={filter('project') ?? ''} onChange={(e) => setFilter('project', e.target.value || undefined)} placeholder="All projects" options={(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} aria-label="Project" />
        <Select
          className="lg:w-44"
          value={filter('assignee') ?? ''}
          onChange={(e) => setFilter('assignee', e.target.value || undefined)}
          aria-label="Assignee"
          options={[{ value: '', label: 'Anyone' }, { value: 'me', label: 'Assigned to me' }, { value: 'unassigned', label: 'Unassigned' }, ...members.options.map((m) => ({ value: m.membershipId, label: m.name }))]}
        />
        <Select className="lg:w-36" value={filter('type') ?? ''} onChange={(e) => setFilter('type', e.target.value || undefined)} placeholder="All types" options={typeOptions} aria-label="Type" />
        <Select className="lg:w-36" value={filter('priority') ?? ''} onChange={(e) => setFilter('priority', e.target.value || undefined)} placeholder="All priorities" options={priorityOptions} aria-label="Priority" />
        {view === 'list' && <Select className="lg:w-36" value={filter('status') ?? ''} onChange={(e) => setFilter('status', e.target.value || undefined)} placeholder="All statuses" options={statusOptions} aria-label="Status" />}
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchText('');
              update({ project: undefined, assignee: undefined, type: undefined, priority: undefined, status: undefined, q: undefined });
            }}
          >
            Clear
          </Button>
        )}
        <Tabs value={view} onValueChange={(v) => update({ view: v === 'list' ? undefined : v })} className="lg:ml-auto">
          <TabsList variant="pill" aria-label="View">
            <TabsTrigger value="list">
              <List /> List
            </TabsTrigger>
            <TabsTrigger value="board">
              <SquareKanban /> Board
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {view === 'board' ? (
        <TaskBoard filters={{ ...filters, status: undefined }} projectId={filters.projectId} onOpenTask={drawer.open} />
      ) : (
        <TaskTable
          data={tasks.data}
          loading={tasks.isLoading || tasks.isFetching}
          error={tasks.error}
          onRetry={() => void tasks.refetch()}
          onOpenTask={drawer.open}
          sort={params.sort}
          onSortChange={setSort}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          emptyState={
            filtered ? (
              <EmptyState icon={Search} title="No tasks match" description="Try a different search or clear the filters." />
            ) : (
              <EmptyState
                icon={ListTodo}
                title="No tasks yet"
                description="Tasks you create or are assigned to will show up here."
                action={
                  can('tasks.create') && (
                    <Button onClick={() => setCreateOpen(true)}>
                      <Plus /> New task
                    </Button>
                  )
                }
              />
            )
          }
        />
      )}

      <TaskFormDialog open={createOpen} onOpenChange={setCreateOpen} projectId={filters.projectId} onCreated={(t) =>
          // Single URL update: closing the dialog and opening the drawer must not race.
          setSp((p) => {
            const n = new URLSearchParams(p);
            n.delete('new');
            n.set('task', t.id);
            return n;
          })
        } />
      <TaskDrawer />
    </>
  );
}
