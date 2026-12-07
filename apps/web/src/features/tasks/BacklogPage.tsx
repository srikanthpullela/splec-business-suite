import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { FolderKanban, Plus } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import { useProjectOptions } from '@/features/projects/api';
import { BacklogList } from './components/BacklogList';
import { TaskDrawer, useTaskDrawer } from './components/TaskDrawer';
import { TaskFormDialog } from './components/TaskFormDialog';

export default function BacklogPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const projects = useProjectOptions();
  const drawer = useTaskDrawer();
  const [creating, setCreating] = useState(false);
  const projectId = sp.get('project') ?? '';
  const setProject = (id: string) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set('project', id);
        else n.delete('project');
        return n;
      },
      { replace: true },
    );

  // Default to the first visible project so the page is useful immediately.
  useEffect(() => {
    if (!projectId && projects.data?.length) setProject(projects.data.find((p) => p.status !== 'COMPLETED' && p.status !== 'CANCELLED')?.id ?? projects.data[0]!.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, projects.data]);

  const project = projects.data?.find((p) => p.id === projectId);

  return (
    <>
      <PageHeader
        title="Backlog"
        description="Groom and prioritise upcoming work, then pull it into To do."
        actions={
          can('tasks.create') &&
          projectId && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> Add to backlog
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <Select className="sm:w-72" value={projectId} onChange={(e) => setProject(e.target.value)} placeholder={projects.isLoading ? 'Loading projects…' : 'Select a project'} options={(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} aria-label="Project" />
        {project && (
          <Link to={`/projects/${project.id}?tab=board`} className="text-sm text-muted-foreground hover:text-foreground hover:underline">
            Open {project.code} board →
          </Link>
        )}
      </div>
      {project && (
        <Alert variant="info" className="mb-5" title="Ready to plan a sprint?">
          Pull prioritised work into a sprint, then track its burndown and the team&apos;s velocity.{' '}
          <Link to={`/sprints?projectId=${project.id}`}>Open {project.code} sprint planning →</Link>
        </Alert>
      )}
      {projects.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : !projects.data?.length ? (
        <Card>
          <EmptyState
            icon={FolderKanban}
            title="No projects yet"
            description="Create a project to start building its backlog."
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
      ) : projectId ? (
        <BacklogList projectId={projectId} statuses={['TODO', 'BACKLOG']} onOpenTask={drawer.open} onCreate={can('tasks.create') ? () => setCreating(true) : undefined} />
      ) : null}
      {projectId && <TaskFormDialog open={creating} onOpenChange={setCreating} projectId={projectId} lockProject defaultStatus="BACKLOG" />}
      <TaskDrawer />
    </>
  );
}
