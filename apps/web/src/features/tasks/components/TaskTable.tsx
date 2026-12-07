import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Paginated, TaskDto } from '@splec/shared';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { cn } from '@/lib/utils';
import { DueDate, MemberCell, PriorityIcon, SeverityBadge, TaskStatusBadge, TaskTypeIcon } from './meta';

export type TaskColumnId = 'key' | 'title' | 'project' | 'status' | 'priority' | 'severity' | 'environment' | 'assignee' | 'reporter' | 'dueDate' | 'storyPoints' | 'createdAt';

const COLUMNS: Record<TaskColumnId, DataTableColumn<TaskDto>> = {
  key: {
    id: 'key',
    header: 'Key',
    sortable: true,
    sortKey: 'number',
    className: 'w-28',
    cell: (t) => (
      <span className="inline-flex items-center gap-2">
        <TaskTypeIcon type={t.type} />
        <span className={cn('whitespace-nowrap font-mono text-xs text-muted-foreground', t.status === 'DONE' && 'line-through')}>{t.key}</span>
      </span>
    ),
  },
  title: {
    id: 'title',
    header: 'Title',
    sortable: true,
    cell: (t) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{t.title}</span>
        {(t.subtaskCount > 0 || t.commentCount > 0 || t.labels.length > 0) && (
          <span className="truncate text-xs text-muted-foreground">
            {[t.subtaskCount ? `${t.subtaskCount} subtasks` : null, t.commentCount ? `${t.commentCount} comments` : null, t.labels.join(', ') || null].filter(Boolean).join(' · ')}
          </span>
        )}
      </span>
    ),
  },
  project: {
    id: 'project',
    header: 'Project',
    hideOnMobile: true,
    cell: (t) => (
      <Link to={`/projects/${t.project.id}`} onClick={(e) => e.stopPropagation()} className="truncate text-sm text-muted-foreground hover:text-foreground hover:underline">
        {t.project.name}
      </Link>
    ),
  },
  status: { id: 'status', header: 'Status', sortable: true, cell: (t) => <TaskStatusBadge status={t.status} /> },
  priority: { id: 'priority', header: 'Priority', sortable: true, hideOnMobile: true, cell: (t) => <PriorityIcon priority={t.priority} withLabel /> },
  severity: { id: 'severity', header: 'Severity', cell: (t) => <SeverityBadge severity={t.severity} /> },
  environment: { id: 'environment', header: 'Environment', hideOnMobile: true, cell: (t) => <span className="line-clamp-1 text-sm text-muted-foreground">{t.environment ?? '—'}</span> },
  assignee: { id: 'assignee', header: 'Assignee', hideOnMobile: true, cell: (t) => <MemberCell member={t.assignee} /> },
  reporter: { id: 'reporter', header: 'Reporter', hideOnMobile: true, cell: (t) => <MemberCell member={t.reporter} empty="—" /> },
  dueDate: { id: 'dueDate', header: 'Due', sortable: true, hideOnMobile: true, cell: (t) => <DueDate date={t.dueDate} overdue={t.overdue} done={t.status === 'DONE'} /> },
  storyPoints: { id: 'storyPoints', header: 'Pts', align: 'right', hideOnMobile: true, cell: (t) => <span className="tabular-nums text-muted-foreground">{t.storyPoints ?? '—'}</span> },
  createdAt: {
    id: 'createdAt',
    header: 'Created',
    sortable: true,
    hideOnMobile: true,
    cell: (t) => <span className="whitespace-nowrap text-sm text-muted-foreground">{new Date(t.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>,
  },
};

export interface TaskTableProps {
  data: Paginated<TaskDto> | TaskDto[] | undefined;
  columns?: TaskColumnId[];
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  onOpenTask: (id: string) => void;
  sort?: string;
  onSortChange?: (sort: string | undefined) => void;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  emptyState?: ReactNode;
  label?: string;
}

export function TaskTable({ columns = ['key', 'title', 'project', 'status', 'priority', 'assignee', 'dueDate', 'storyPoints'], onOpenTask, label = 'Tasks', ...rest }: TaskTableProps) {
  return (
    <DataTable
      label={label}
      getRowId={(t) => t.id}
      onRowClick={(t) => onOpenTask(t.id)}
      columns={columns.map((c) => COLUMNS[c])}
      rowClassName={(t) => (t.status === 'DONE' ? 'text-muted-foreground' : undefined)}
      {...rest}
    />
  );
}
