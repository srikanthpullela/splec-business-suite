import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AuditLogDto, AuditLogFiltersDto, Paginated } from '@splec/shared';
import { api } from '@/lib/api';

export interface AuditLogParams {
  page: number;
  pageSize: number;
  q?: string;
  entityType?: string;
  action?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
}

export const auditKeys = {
  all: ['audit-logs'] as const,
  list: (p: AuditLogParams) => ['audit-logs', 'list', p] as const,
  filters: () => ['audit-logs', 'filters'] as const,
};

export function useAuditLogs(params: AuditLogParams) {
  return useQuery({
    queryKey: auditKeys.list(params),
    queryFn: ({ signal }) => api.get<Paginated<AuditLogDto>>('/audit-logs', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useAuditLogFilters() {
  return useQuery({
    queryKey: auditKeys.filters(),
    queryFn: ({ signal }) => api.get<AuditLogFiltersDto>('/audit-logs/filters', { signal }),
    staleTime: 5 * 60_000,
  });
}
