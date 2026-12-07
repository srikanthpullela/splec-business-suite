import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CircleCheck, Flag, Search } from 'lucide-react';
import { toast } from 'sonner';
import type { MilestoneDto } from '@splec/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDebouncedValue } from '@/lib/hooks';
import { cn, formatCurrency, formatDate, pluralize } from '@/lib/utils';
import { useMilestones, useProjectOptions, useUpdateMilestone } from './api';
import { ProgressBar } from './components/shared';

const DAY = 86_400_000;
type GroupKey = 'overdue' | 'soon' | 'later' | 'undated' | 'completed';
const GROUPS: { key: GroupKey; title: string; hint: string }[] = [
  { key: 'overdue', title: 'Overdue', hint: 'Past due and not completed' },
  { key: 'soon', title: 'Due in the next 14 days', hint: '' },
  { key: 'later', title: 'Later', hint: '' },
  { key: 'undated', title: 'No due date', hint: '' },
  { key: 'completed', title: 'Completed', hint: '' },
];

function groupOf(m: MilestoneDto, today: string): GroupKey {
  if (m.status === 'COMPLETED') return 'completed';
  if (m.overdue || m.status === 'MISSED') return 'overdue';
  if (!m.dueDate) return 'undated';
  return Date.parse(m.dueDate) - Date.parse(today) <= 14 * DAY ? 'soon' : 'later';
}

export default function MilestonesPage() {
  const { session, can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const projectId = sp.get('project') ?? '';
  const showCompleted = sp.get('completed') === '1';
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 300);
  const projects = useProjectOptions();
  const list = useMilestones({ pageSize: 200, projectId: projectId || undefined, q: q || undefined, status: showCompleted ? undefined : 'PENDING,IN_PROGRESS,MISSED' });
  const update = useUpdateMilestone();
  const canManage = can('milestones.manage');
  const currency = session?.tenant?.currency ?? 'INR';
  const setParam = (k: string, v: string | undefined) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );

  const today = new Date().toISOString().slice(0, 10);
  const grouped = useMemo(() => {
    const out: Record<GroupKey, MilestoneDto[]> = { overdue: [], soon: [], later: [], undated: [], completed: [] };
    for (const m of list.data?.items ?? []) out[groupOf(m, today)].push(m);
    out.completed.sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
    return out;
  }, [list.data, today]);

  return (
    <>
      <PageHeader title="Milestones" description="Key delivery dates across all your projects." />
      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input leading={<Search className="size-4" />} placeholder="Search milestone or project…" value={search} onChange={(e) => setSearch(e.target.value)} className="sm:max-w-xs" aria-label="Search milestones" />
        <Select className="sm:w-60" value={projectId} onChange={(e) => setParam('project', e.target.value || undefined)} placeholder="All projects" options={(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} aria-label="Project" />
        <label className="flex items-center gap-2 text-sm text-muted-foreground sm:ml-auto">
          <Switch checked={showCompleted} onCheckedChange={(c) => setParam('completed', c ? '1' : undefined)} aria-label="Show completed" /> Show completed
        </label>
      </div>

      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <div className="space-y-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : list.data.items.length === 0 ? (
        <Card>
          <EmptyState icon={Flag} title={q || projectId ? 'No matching milestones' : 'No open milestones'} description="Milestones are added from a project's Milestones tab." />
        </Card>
      ) : (
        <div className="space-y-6">
          {GROUPS.filter((g) => grouped[g.key].length > 0).map((g) => (
            <section key={g.key} aria-label={g.title}>
              <h2 className={cn('mb-2 flex items-center gap-2 text-sm font-semibold', g.key === 'overdue' && 'text-destructive')}>
                {g.title}
                <span className="font-normal text-muted-foreground">{grouped[g.key].length}</span>
              </h2>
              <Card className="divide-y overflow-hidden p-0">
                {grouped[g.key].map((m) => (
                  <div key={m.id} className={cn('flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4', g.key === 'overdue' && 'bg-destructive/4')}>
                    <div className="min-w-0 flex-1">
                      <p className={cn('truncate font-medium', m.status === 'COMPLETED' && 'text-muted-foreground')}>{m.name}</p>
                      <Link to={`/projects/${m.project.id}?tab=milestones`} className="text-xs text-muted-foreground hover:text-foreground hover:underline">
                        <span className="font-mono">{m.project.code}</span> · {m.project.name}
                      </Link>
                    </div>
                    <span className="flex w-32 items-center gap-2" title={`${m.taskCounts.done}/${pluralize(m.taskCounts.total, 'linked task')} done`}>
                      <ProgressBar value={m.taskCounts.total ? (m.taskCounts.done / m.taskCounts.total) * 100 : 0} className="w-16" />
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {m.taskCounts.done}/{m.taskCounts.total}
                      </span>
                    </span>
                    <span className={cn('w-28 text-sm tabular-nums', m.overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                      {m.status === 'COMPLETED' && m.completedAt ? `Done ${formatDate(m.completedAt, 'd MMM')}` : m.dueDate ? formatDate(m.dueDate) : 'No date'}
                    </span>
                    <span className="w-28 text-right text-sm tabular-nums">{m.amount ? formatCurrency(m.amount, currency) : '—'}</span>
                    <span className="w-24">
                      <StatusBadge status={m.status} />
                    </span>
                    {canManage && (
                      <span className="w-28 text-right">
                        {m.status !== 'COMPLETED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={update.isPending}
                            onClick={() =>
                              update.mutate(
                                { id: m.id, status: 'COMPLETED' },
                                { onSuccess: () => toast.success(`“${m.name}” completed`), onError: (e) => toast.error("Couldn't complete the milestone", { description: apiErrorMessage(e) }) },
                              )
                            }
                          >
                            <CircleCheck /> Complete
                          </Button>
                        )}
                      </span>
                    )}
                  </div>
                ))}
              </Card>
            </section>
          ))}
          {list.data.total > list.data.items.length && <p className="text-xs text-muted-foreground">Showing the first {list.data.items.length} of {list.data.total} milestones. Filter by project to narrow down.</p>}
        </div>
      )}
    </>
  );
}
