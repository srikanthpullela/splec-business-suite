import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FilterX, Search, ScrollText } from 'lucide-react';
import { enumLabel, type AuditLogDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { AuditLogSheet } from './audit/AuditLogSheet';
import { useAuditLogFilters, useAuditLogs } from './audit/api';

const isDate = (v: string | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default function AuditLogsPage() {
  const { params, filter, setFilter, setSearch, setPage, setPageSize, update } = useListParams({ pageSize: 25 });
  const [sp, setSp] = useSearchParams();
  const [term, setTerm] = useState(params.q ?? '');
  const debounced = useDebouncedValue(term, 300);

  useEffect(() => {
    if ((debounced || undefined) !== params.q) setSearch(debounced.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const entityType = filter('entityType');
  const action = filter('action');
  const actorUserId = filter('actor');
  const from = isDate(filter('from')) ? filter('from') : undefined;
  const to = isDate(filter('to')) ? filter('to') : undefined;

  const logs = useAuditLogs({ page: params.page, pageSize: params.pageSize, q: params.q, entityType, action, actorUserId, from, to });
  const filters = useAuditLogFilters();
  const selectedId = sp.get('log');
  const selected = logs.data?.items.find((l) => l.id === selectedId) ?? null;
  const hasFilters = !!(params.q || entityType || action || actorUserId || from || to);

  const select = (log: AuditLogDto | null) =>
    setSp(
      (p) => {
        if (log) p.set('log', log.id);
        else p.delete('log');
        return p;
      },
      { replace: true },
    );

  const clear = () => {
    setTerm('');
    update({ q: undefined, entityType: undefined, action: undefined, actor: undefined, from: undefined, to: undefined });
  };

  return (
    <>
      <PageHeader title="Audit logs" description="An append-only record of important changes in your company — who did what, and when." />

      <Card className="mb-4 p-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))_auto_auto_auto]">
          <Input
            leading={<Search className="size-4" />}
            placeholder="Search summary, action or person…"
            aria-label="Search audit logs"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          <Select
            aria-label="Entity type"
            value={entityType ?? ''}
            onChange={(e) => setFilter('entityType', e.target.value || undefined)}
            placeholder="All entities"
            options={(filters.data?.entityTypes ?? []).map((t) => ({ value: t, label: enumLabel(t) }))}
          />
          <Select
            aria-label="Action"
            value={action ?? ''}
            onChange={(e) => setFilter('action', e.target.value || undefined)}
            placeholder="All actions"
            options={(filters.data?.actions ?? []).map((a) => ({ value: a, label: a }))}
          />
          <Select
            aria-label="Actor"
            value={actorUserId ?? ''}
            onChange={(e) => setFilter('actor', e.target.value || undefined)}
            placeholder="Anyone"
            options={(filters.data?.actors ?? []).map((a) => ({ value: a.userId, label: a.name }))}
          />
          <Input type="date" aria-label="From date" value={from ?? ''} max={to} onChange={(e) => setFilter('from', e.target.value || undefined)} className="lg:w-36" />
          <Input type="date" aria-label="To date" value={to ?? ''} min={from} onChange={(e) => setFilter('to', e.target.value || undefined)} className="lg:w-36" />
          <Button variant="ghost" onClick={clear} disabled={!hasFilters}>
            <FilterX /> Clear
          </Button>
        </div>
      </Card>

      <DataTable
        label="Audit logs"
        data={logs.data}
        loading={logs.isLoading || (logs.isFetching && logs.isPlaceholderData)}
        error={logs.error}
        onRetry={() => void logs.refetch()}
        getRowId={(l) => l.id}
        onRowClick={select}
        rowClassName={(l) => (l.id === selectedId ? 'bg-accent' : undefined)}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        pageSizeOptions={[25, 50, 100]}
        skeletonRows={10}
        emptyState={
          <EmptyState
            icon={ScrollText}
            title={hasFilters ? 'No matching entries' : 'No audit entries yet'}
            description={hasFilters ? 'Try a different search or clear the filters.' : 'Important changes such as creating invoices or editing roles are recorded here.'}
            action={
              hasFilters ? (
                <Button variant="outline" size="sm" onClick={clear}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        }
        columns={[
          {
            id: 'createdAt',
            header: 'Time',
            className: 'whitespace-nowrap',
            cell: (l) => (
              <Tooltip content={formatDateTime(l.createdAt)}>
                <span className="text-sm tabular-nums text-muted-foreground">{formatRelative(l.createdAt)}</span>
              </Tooltip>
            ),
          },
          {
            id: 'actor',
            header: 'Actor',
            cell: (l) => (
              <span className="flex items-center gap-2">
                <Avatar name={l.actorName ?? 'System'} size="xs" />
                <span className="truncate text-sm">{l.actorName ?? 'System'}</span>
              </span>
            ),
          },
          {
            id: 'action',
            header: 'Action',
            cell: (l) => (
              <Badge variant="secondary" className="font-mono text-[11px]">
                {l.action}
              </Badge>
            ),
          },
          {
            id: 'entity',
            header: 'Entity',
            hideOnMobile: true,
            cell: (l) => <span className="text-sm text-muted-foreground">{enumLabel(l.entityType)}</span>,
          },
          {
            id: 'summary',
            header: 'Summary',
            hideOnMobile: true,
            className: 'max-w-md',
            cell: (l) => <span className="line-clamp-1 text-sm">{l.summary ?? '—'}</span>,
          },
        ]}
      />

      <AuditLogSheet log={selected} onClose={() => select(null)} />
    </>
  );
}
