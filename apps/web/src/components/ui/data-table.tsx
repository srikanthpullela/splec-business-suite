import type { KeyboardEvent, ReactNode } from 'react';
import type { Paginated } from '@splec/shared';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from 'lucide-react';
import { cn, formatNumber } from '@/lib/utils';
import { Button } from './button';
import { EmptyState } from './empty-state';
import { ErrorState } from './error-state';
import { Skeleton } from './skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table';

export interface DataTableColumn<T> {
  /** Unique column id. Also used as the sort key unless `sortKey` is given. */
  id: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  /** Enable sorting; the value sent as `sort` is `sortKey ?? id` (prefixed with "-" for desc). */
  sortable?: boolean;
  sortKey?: string;
  align?: 'left' | 'right' | 'center';
  className?: string;
  headerClassName?: string;
  /** Hide below the md breakpoint to keep mobile tables readable. */
  hideOnMobile?: boolean;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  /** Either a server page or a plain array (client-side, no pagination controls). */
  data: Paginated<T> | T[] | undefined;
  getRowId: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  onRowClick?: (row: T) => void;
  /** Current sort, e.g. "name" or "-createdAt". */
  sort?: string;
  onSortChange?: (sort: string | undefined) => void;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  emptyState?: ReactNode;
  skeletonRows?: number;
  className?: string;
  /** Accessible label for the table. */
  label?: string;
  rowClassName?: (row: T) => string | undefined;
}

const alignCls = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

export function DataTable<T>({
  columns,
  data,
  getRowId,
  loading,
  error,
  onRetry,
  onRowClick,
  sort,
  onSortChange,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  emptyState,
  skeletonRows = 8,
  className,
  label,
  rowClassName,
}: DataTableProps<T>) {
  const rows: T[] = Array.isArray(data) ? data : (data?.items ?? []);
  const page = Array.isArray(data) ? undefined : data;
  const sortField = sort?.replace(/^-/, '');
  const sortDesc = sort?.startsWith('-');

  const toggleSort = (key: string) => {
    if (!onSortChange) return;
    if (sortField !== key) onSortChange(key);
    else if (!sortDesc) onSortChange(`-${key}`);
    else onSortChange(undefined);
  };

  const onRowKey = (e: KeyboardEvent<HTMLTableRowElement>, row: T) => {
    if (onRowClick && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onRowClick(row);
    }
  };

  const showSkeleton = loading && rows.length === 0;

  return (
    <div className={cn('overflow-hidden rounded-xl border bg-card shadow-xs', className)}>
      {error && rows.length === 0 ? (
        <ErrorState error={error} onRetry={onRetry} compact />
      ) : (
        <Table aria-label={label} aria-busy={loading || undefined}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((col) => {
                const key = col.sortKey ?? col.id;
                const active = sortField === key;
                const ariaSort = active ? (sortDesc ? 'descending' : 'ascending') : col.sortable ? 'none' : undefined;
                return (
                  <TableHead
                    key={col.id}
                    aria-sort={ariaSort}
                    className={cn(alignCls[col.align ?? 'left'], col.hideOnMobile && 'hidden md:table-cell', col.headerClassName)}
                  >
                    {col.sortable && onSortChange ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(key)}
                        className={cn(
                          '-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                          active && 'text-foreground',
                          col.align === 'right' && 'flex-row-reverse',
                        )}
                      >
                        {col.header}
                        {active ? (
                          sortDesc ? <ArrowDown className="size-3.5" /> : <ArrowUp className="size-3.5" />
                        ) : (
                          <ChevronsUpDown className="size-3.5 opacity-50" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {showSkeleton ? (
              Array.from({ length: skeletonRows }).map((_, i) => (
                <TableRow key={`sk-${i}`}>
                  {columns.map((col, ci) => (
                    <TableCell key={col.id} className={cn(col.hideOnMobile && 'hidden md:table-cell')}>
                      <Skeleton className={cn('h-4', ci === 0 ? 'w-40' : 'w-20', col.align === 'right' && 'ml-auto')} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columns.length} className="p-0">
                  {emptyState ?? <EmptyState compact title="No results" description="Nothing to show here yet." />}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row, ri) => (
                <TableRow
                  key={getRowId(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={onRowClick ? (e) => onRowKey(e, row) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={cn(
                    'hover:bg-muted/50',
                    onRowClick && 'cursor-pointer focus-visible:bg-muted/60 focus-visible:outline-none',
                    loading && 'opacity-60',
                    rowClassName?.(row),
                  )}
                >
                  {columns.map((col) => (
                    <TableCell
                      key={col.id}
                      className={cn(alignCls[col.align ?? 'left'], col.hideOnMobile && 'hidden md:table-cell', col.className)}
                    >
                      {col.cell(row, ri)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}
      {page && page.total > 0 && (onPageChange || onPageSizeChange) && (
        <Pagination
          page={page.page}
          pageSize={page.pageSize}
          total={page.total}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          pageSizeOptions={pageSizeOptions}
          disabled={loading}
        />
      )}
    </div>
  );
}

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  disabled?: boolean;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  disabled,
}: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-col gap-2 border-t bg-subtle px-4 py-2.5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="tabular-nums">
        Showing <span className="font-medium text-foreground">{formatNumber(from)}</span>–
        <span className="font-medium text-foreground">{formatNumber(to)}</span> of{' '}
        <span className="font-medium text-foreground">{formatNumber(total)}</span>
      </p>
      <div className="flex items-center gap-3">
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5">
            Rows
            <select
              value={pageSize}
              disabled={disabled}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-7 rounded-md border border-input bg-background px-1.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {pageSizeOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="tabular-nums">
          Page {page} of {pageCount}
        </span>
        {onPageChange && (
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              className="size-7"
              aria-label="Previous page"
              disabled={disabled || page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              className="size-7"
              aria-label="Next page"
              disabled={disabled || page >= pageCount}
              onClick={() => onPageChange(page + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
    </nav>
  );
}
