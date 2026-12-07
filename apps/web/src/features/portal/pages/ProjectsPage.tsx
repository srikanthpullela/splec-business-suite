import { Link } from 'react-router';
import { CalendarClock, CheckCircle2, FolderKanban, Milestone } from 'lucide-react';
import type { PortalProjectDto } from '@splec/shared';
import { formatDate } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { usePortalProjects } from '../api';
import { PortalPageHeader, PortalStatusBadge, ProgressBar } from '../components/primitives';
import { usePortal, usePortalTitle } from '../lib';

export default function ProjectsPage() {
  const me = usePortal();
  usePortalTitle('Projects');
  const q = usePortalProjects();
  const projects = q.data ?? [];
  const active = projects.filter((p) => p.status !== 'COMPLETED' && p.status !== 'CANCELLED');
  const closed = projects.filter((p) => p.status === 'COMPLETED' || p.status === 'CANCELLED');

  return (
    <>
      <PortalPageHeader title="Projects" description={`Everything ${me.company.name} is delivering for ${me.client.name}.`} />
      {q.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44 w-full rounded-xl" />
          ))}
        </div>
      ) : q.error ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Card>
      ) : projects.length === 0 ? (
        <Card>
          <EmptyState
            icon={FolderKanban}
            title="No projects shared yet"
            description={`When ${me.company.name} shares a project with you, you’ll be able to follow its progress, milestones and deliverables here.`}
          />
        </Card>
      ) : (
        <div className="space-y-8">
          {active.length > 0 && <ProjectGrid projects={active} />}
          {closed.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-muted-foreground">Completed & closed</h2>
              <ProjectGrid projects={closed} />
            </section>
          )}
        </div>
      )}
    </>
  );
}

function ProjectGrid({ projects }: { projects: PortalProjectDto[] }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {projects.map((p) => (
        <li key={p.id}>
          <Link
            to={`/portal/projects/${p.id}`}
            className="group flex h-full flex-col gap-4 rounded-xl border bg-card p-5 shadow-xs outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-xs text-muted-foreground">{p.code}</p>
                <h2 className="truncate text-base font-semibold group-hover:text-primary">{p.name}</h2>
              </div>
              <PortalStatusBadge status={p.status} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-muted-foreground">Progress</span>
                <span className="font-semibold tabular-nums">{p.progress}%</span>
              </div>
              <ProgressBar value={p.progress} label={`${p.name} progress`} />
            </div>
            <dl className="mt-auto grid grid-cols-2 gap-3 text-sm">
              <div className="min-w-0">
                <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Milestone className="size-3.5" /> Next milestone
                </dt>
                <dd className="truncate font-medium">
                  {p.nextMilestone ? `${p.nextMilestone.name}${p.nextMilestone.dueDate ? ` · ${formatDate(p.nextMilestone.dueDate, 'd MMM')}` : ''}` : p.milestoneCounts.total ? 'All complete' : '—'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                  <CheckCircle2 className="size-3.5" /> Deliverables
                </dt>
                <dd className="font-medium tabular-nums">{p.deliverableCounts.total ? `${p.deliverableCounts.done} of ${p.deliverableCounts.total} done` : '—'}</dd>
              </div>
              <div className="col-span-2 flex items-center gap-1 text-xs text-muted-foreground">
                <CalendarClock className="size-3.5" />
                {p.startDate || p.dueDate ? `${p.startDate ? formatDate(p.startDate) : 'TBD'} → ${p.dueDate ? formatDate(p.dueDate) : 'TBD'}` : 'Schedule to be confirmed'}
                {p.managerName && <span className="ml-auto">Your contact: {p.managerName}</span>}
              </div>
            </dl>
          </Link>
        </li>
      ))}
    </ul>
  );
}
