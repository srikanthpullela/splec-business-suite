import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CalendarClock, Columns3, List, Plus, Search, Settings2, Target } from 'lucide-react';
import { LEAD_SOURCES, enumLabel, type LeadDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useAuth, useSession } from '@/lib/auth';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { useLeadBoard, useLeads, useMemberOptions, usePipelineStages, type LeadFilters } from './api';
import { LeadBoard } from './components/LeadBoard';
import { LeadFormDialog } from './components/LeadFormDialog';
import { StageSettingsDialog } from './components/StageSettingsDialog';
import { MemberChip, StageBadge, followUpState } from './components/shared';

type View = 'board' | 'list';

export default function LeadsPage() {
  const navigate = useNavigate();
  const session = useSession();
  const { can } = useAuth();
  const currency = session.tenant?.currency ?? 'INR';
  const [sp, setSp] = useSearchParams();
  const { params, filter, setFilter, setPage, setPageSize, setSearch, setSort, update } = useListParams({ pageSize: 20 });
  const view: View = sp.get('view') === 'list' ? 'list' : 'board';
  const [stagesOpen, setStagesOpen] = useState(false);
  const [newStageId, setNewStageId] = useState<string>();
  const createOpen = sp.get('new') === '1';

  const [search, setSearchText] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((debounced || undefined) !== params.q) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const filters: LeadFilters = useMemo(
    () => ({
      q: params.q,
      assignedToId: filter('assignedToId'),
      source: filter('source'),
      followUpDue: filter('followUpDue') === 'true' ? true : undefined,
    }),
    [params.q, filter],
  );
  const stageId = filter('stageId');
  const filtered = Boolean(filters.q || filters.assignedToId || filters.source || filters.followUpDue);

  const stages = usePipelineStages();
  const members = useMemberOptions();
  const board = useLeadBoard(filters, view === 'board');
  const list = useLeads({ ...filters, stageId, page: params.page, pageSize: params.pageSize, sort: params.sort }, view === 'list');

  const setView = (v: View) => update({ view: v === 'board' ? undefined : v, page: undefined });
  const openCreate = (stage?: string) => {
    setNewStageId(stage);
    setSp((p) => {
      p.set('new', '1');
      return p;
    });
  };
  const closeCreate = () =>
    setSp(
      (p) => {
        p.delete('new');
        return p;
      },
      { replace: true },
    );

  const canCreate = can('leads.create');
  const canUpdate = can('leads.update');
  const totalLeads = board.data?.stages.reduce((n, s) => n + s.leadCount, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leads"
        description="Track prospects through your sales pipeline, from first contact to won deal."
        actions={
          <>
            {canUpdate && (
              <Button variant="outline" onClick={() => setStagesOpen(true)}>
                <Settings2 /> Stages
              </Button>
            )}
            {canCreate && (
              <Button onClick={() => openCreate()}>
                <Plus /> New lead
              </Button>
            )}
          </>
        }
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="sm:w-64">
            <Input
              aria-label="Search leads"
              placeholder="Search name, company, email…"
              leading={<Search />}
              value={search}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>
          {view === 'list' && (
            <div className="sm:w-44">
              <Select
                aria-label="Stage"
                placeholder="All stages"
                value={stageId ?? ''}
                onChange={(e) => setFilter('stageId', e.target.value || undefined)}
                options={(stages.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
              />
            </div>
          )}
          <div className="sm:w-40">
            <Select
              aria-label="Source"
              placeholder="All sources"
              value={filters.source ?? ''}
              onChange={(e) => setFilter('source', e.target.value || undefined)}
              options={enumOptions(LEAD_SOURCES, enumLabel)}
            />
          </div>
          <div className="sm:w-48">
            <Select
              aria-label="Assigned to"
              placeholder="Anyone"
              value={filters.assignedToId ?? ''}
              onChange={(e) => setFilter('assignedToId', e.target.value || undefined)}
              options={[{ value: 'me', label: 'Assigned to me' }, ...(members.data ?? []).map((m) => ({ value: m.membershipId, label: m.name }))]}
            />
          </div>
          <div className="flex items-center gap-2 px-1">
            <Switch
              id="followups-due"
              checked={!!filters.followUpDue}
              onCheckedChange={(c) => setFilter('followUpDue', c ? 'true' : undefined)}
            />
            <Label htmlFor="followups-due" className="flex items-center gap-1 whitespace-nowrap text-sm font-normal">
              <CalendarClock className="size-3.5 text-muted-foreground" /> Follow-ups due
            </Label>
          </div>
        </div>
        <div className="inline-flex w-fit shrink-0 rounded-lg border bg-subtle p-0.5" role="tablist" aria-label="View">
          {(['board', 'list'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              type="button"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                view === v ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {v === 'board' ? <Columns3 className="size-4" /> : <List className="size-4" />}
              {v === 'board' ? 'Board' : 'List'}
            </button>
          ))}
        </div>
      </div>

      {view === 'board' ? (
        board.error && !board.data ? (
          <ErrorState error={board.error} onRetry={() => board.refetch()} />
        ) : (
          <div className="space-y-3">
            {totalLeads === 0 && !filtered && (
              <EmptyState
                compact
                icon={Target}
                title="Your pipeline is empty"
                description="Add your first prospect to start tracking deals through each stage."
                action={canCreate && <Button size="sm" onClick={() => openCreate()}><Plus /> New lead</Button>}
              />
            )}
            <LeadBoard
            board={board.data}
            filters={filters}
            loading={board.isLoading}
            filtered={filtered}
            canMove={canUpdate}
            canCreate={canCreate}
            currency={currency}
            onAddLead={openCreate}
            />
          </div>
        )
      ) : (
        <DataTable<LeadDto>
          label="Leads"
          data={list.data}
          loading={list.isLoading || list.isFetching}
          error={list.error}
          onRetry={() => list.refetch()}
          getRowId={(l) => l.id}
          onRowClick={(l) => navigate(`/crm/leads/${l.id}`)}
          sort={params.sort}
          onSortChange={setSort}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          emptyState={
            <EmptyState
              compact
              icon={Target}
              title={filtered || stageId ? 'No leads match your filters' : 'No leads yet'}
              description={filtered || stageId ? 'Try a different search or clear the filters.' : 'Add your first prospect to start tracking your pipeline.'}
              action={!filtered && !stageId && canCreate && <Button size="sm" onClick={() => openCreate()}><Plus /> New lead</Button>}
            />
          }
          columns={[
            {
              id: 'title',
              header: 'Lead',
              sortable: true,
              cell: (l) => (
                <div className="min-w-0">
                  <p className="truncate font-medium">{l.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{l.companyName ? `${l.contactName} · ${l.companyName}` : l.contactName}</p>
                </div>
              ),
            },
            { id: 'stage', header: 'Stage', cell: (l) => <StageBadge stage={l.stage} /> },
            { id: 'source', header: 'Source', hideOnMobile: true, cell: (l) => enumLabel(l.source) },
            { id: 'budget', header: 'Budget', sortable: true, align: 'right', cell: (l) => (l.budget ? formatCurrency(l.budget, l.currency) : '—') },
            { id: 'assignedTo', header: 'Owner', hideOnMobile: true, cell: (l) => <MemberChip member={l.assignedTo} /> },
            {
              id: 'followUpAt',
              header: 'Follow-up',
              sortable: true,
              hideOnMobile: true,
              cell: (l) => {
                const st = l.stage.type === 'OPEN' ? followUpState(l.followUpAt) : null;
                return (
                  <span className={cn(st === 'overdue' && 'font-medium text-destructive', st === 'today' && 'font-medium text-warning')}>
                    {formatDate(l.followUpAt, 'd MMM yyyy')}
                  </span>
                );
              },
            },
            { id: 'createdAt', header: 'Created', sortable: true, hideOnMobile: true, cell: (l) => formatDate(l.createdAt) },
          ]}
        />
      )}

      <LeadFormDialog
        open={createOpen}
        defaultStageId={newStageId}
        onOpenChange={(o) => {
          if (!o) {
            closeCreate();
            setNewStageId(undefined);
          }
        }}
      />
      {canUpdate && <StageSettingsDialog open={stagesOpen} onOpenChange={setStagesOpen} />}
    </div>
  );
}
