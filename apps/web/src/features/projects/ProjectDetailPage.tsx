import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import { enumLabel } from '@splec/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue } from '@/lib/hooks';
import { useMemberOptions, useProject } from './api';
import { MilestonesTab } from './components/MilestonesTab';
import { OverviewTab } from './components/OverviewTab';
import { SettingsTab } from './components/SettingsTab';
import { HealthBadge } from './components/shared';
import { TeamTab } from './components/TeamTab';
import { useTasks } from '@/features/tasks/api';
import { BacklogList } from '@/features/tasks/components/BacklogList';
import { TaskBoard } from '@/features/tasks/components/TaskBoard';
import { TaskDrawer, useTaskDrawer } from '@/features/tasks/components/TaskDrawer';
import { TaskFormDialog } from '@/features/tasks/components/TaskFormDialog';
import { TaskTable } from '@/features/tasks/components/TaskTable';
import { priorityOptions, statusOptions, typeOptions } from '@/features/tasks/components/meta';
import { ProjectRepositoriesCard } from './slots/ProjectRepositoriesCard';

const TABS = ['overview', 'board', 'list', 'backlog', 'milestones', 'team', 'settings'] as const;
type Tab = (typeof TABS)[number];

export default function ProjectDetailPage() {
  const { id = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(sp.get('tab') ?? '') ? (sp.get('tab') as Tab) : 'overview';
  const setTab = (t: string) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (t === 'overview') n.delete('tab');
        else n.set('tab', t);
        return n;
      },
      { replace: true },
    );
  const { can } = useAuth();
  const q = useProject(id);
  const drawer = useTaskDrawer();
  const [newTask, setNewTask] = useState<{ status?: 'BACKLOG' } | null>(null);
  useBreadcrumb(q.data?.name);

  if (q.isLoading)
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-9 w-full" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  if (!q.data)
    return isApiError(q.error) && q.error.status === 404 ? (
      <EmptyState
        title="Project not found"
        description="It may have been deleted, or you're not a member of it."
        action={
          <Button asChild variant="outline">
            <Link to="/projects">
              <ArrowLeft /> Back to projects
            </Link>
          </Button>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} />
    );

  const p = q.data;
  return (
    <>
      <PageHeader
        title={p.name}
        meta={
          <>
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground">{p.code}</span>
            <StatusBadge status={p.status} />
            <HealthBadge health={p.health} />
          </>
        }
        description={
          <>
            {p.client ? p.client.name : 'Internal project'}
            {p.manager && <> · Managed by {p.manager.name}</>} · {enumLabel(p.billingType)}
          </>
        }
        actions={
          can('tasks.create') && (
            <Button onClick={() => setNewTask({})}>
              <Plus /> New task
            </Button>
          )
        }
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Project sections">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="board">Board</TabsTrigger>
          <TabsTrigger value="list">List</TabsTrigger>
          <TabsTrigger value="backlog">Backlog</TabsTrigger>
          <TabsTrigger value="milestones">Milestones</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <OverviewTab project={p} onTab={setTab} />
          <ProjectRepositoriesCard projectId={p.id} />
        </TabsContent>
        <TabsContent value="board">
          <BoardTab projectId={p.id} onOpenTask={drawer.open} />
        </TabsContent>
        <TabsContent value="list">
          <ListTab projectId={p.id} onOpenTask={drawer.open} />
        </TabsContent>
        <TabsContent value="backlog">
          <BacklogList projectId={p.id} statuses={['BACKLOG']} onOpenTask={drawer.open} onCreate={can('tasks.create') ? () => setNewTask({ status: 'BACKLOG' }) : undefined} />
        </TabsContent>
        <TabsContent value="milestones">
          <MilestonesTab project={p} />
        </TabsContent>
        <TabsContent value="team">
          <TeamTab project={p} />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsTab project={p} />
        </TabsContent>
      </Tabs>

      <TaskFormDialog
        open={!!newTask}
        onOpenChange={(o) => !o && setNewTask(null)}
        projectId={p.id}
        lockProject
        defaultStatus={newTask?.status ?? (tab === 'backlog' ? 'BACKLOG' : 'TODO')}
        onCreated={(t) => drawer.open(t.id)}
      />
      <TaskDrawer />
    </>
  );
}

function BoardTab({ projectId, onOpenTask }: { projectId: string; onOpenTask: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const [mine, setMine] = useState(false);
  const [type, setType] = useState('');
  const q = useDebouncedValue(search.trim(), 300);
  const filters = useMemo(() => ({ projectId, q: q || undefined, assigneeId: mine ? 'me' : undefined, type: type || undefined }), [projectId, q, mine, type]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input leading={<Search className="size-4" />} placeholder="Filter by key or title…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full sm:w-64" aria-label="Filter tasks" />
        <Select className="w-40" value={type} onChange={(e) => setType(e.target.value)} placeholder="All types" options={typeOptions} aria-label="Type" />
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch checked={mine} onCheckedChange={setMine} aria-label="Only my tasks" /> Only my tasks
        </label>
      </div>
      <TaskBoard filters={filters} projectId={projectId} onOpenTask={onOpenTask} />
    </div>
  );
}

function ListTab({ projectId, onOpenTask }: { projectId: string; onOpenTask: (id: string) => void }) {
  const members = useMemberOptions();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [priority, setPriority] = useState('');
  const [assigneeId, setAssignee] = useState('');
  const [sort, setSort] = useState<string | undefined>('-createdAt');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const q = useDebouncedValue(search.trim(), 300);
  const tasks = useTasks({ projectId, q: q || undefined, status: status || undefined, type: type || undefined, priority: priority || undefined, assigneeId: assigneeId || undefined, sort, page, pageSize });
  const reset = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input leading={<Search className="size-4" />} placeholder="Search key or title…" value={search} onChange={(e) => reset(setSearch)(e.target.value)} className="w-full sm:w-64" aria-label="Search tasks" />
        <Select className="w-36" value={status} onChange={(e) => reset(setStatus)(e.target.value)} placeholder="All statuses" options={statusOptions} aria-label="Status" />
        <Select className="w-36" value={type} onChange={(e) => reset(setType)(e.target.value)} placeholder="All types" options={typeOptions} aria-label="Type" />
        <Select className="w-36" value={priority} onChange={(e) => reset(setPriority)(e.target.value)} placeholder="All priorities" options={priorityOptions} aria-label="Priority" />
        <Select
          className="w-44"
          value={assigneeId}
          onChange={(e) => reset(setAssignee)(e.target.value)}
          aria-label="Assignee"
          options={[{ value: '', label: 'Anyone' }, { value: 'me', label: 'Assigned to me' }, { value: 'unassigned', label: 'Unassigned' }, ...members.options.map((m) => ({ value: m.membershipId, label: m.name }))]}
        />
      </div>
      <TaskTable
        columns={['key', 'title', 'status', 'priority', 'assignee', 'dueDate', 'storyPoints']}
        data={tasks.data}
        loading={tasks.isLoading || tasks.isFetching}
        error={tasks.error}
        onRetry={() => void tasks.refetch()}
        onOpenTask={onOpenTask}
        sort={sort}
        onSortChange={reset(setSort)}
        onPageChange={setPage}
        onPageSizeChange={reset(setPageSize)}
        emptyState={<EmptyState title="No tasks match" description="Adjust the filters or create a task." compact />}
      />
    </div>
  );
}
