import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Paginated,
  PlanDto,
  PlatformAuditLogDto,
  PlatformOverviewDto,
  PlatformTenantDto,
  UpdatePlanInput,
  UpdatePlatformTenantInput,
} from '@splec/shared';
import { api } from '@/lib/api';

export interface PlatformTenantParams {
  page: number;
  pageSize: number;
  q?: string;
  status?: string;
  planKey?: string;
}

export const platformKeys = {
  all: ['platform'] as const,
  overview: () => ['platform', 'overview'] as const,
  tenants: (p: PlatformTenantParams) => ['platform', 'tenants', p] as const,
  plans: () => ['platform', 'plans'] as const,
  audit: (page: number) => ['platform', 'audit', page] as const,
};

export function usePlatformOverview() {
  return useQuery({ queryKey: platformKeys.overview(), queryFn: ({ signal }) => api.get<PlatformOverviewDto>('/platform/overview', { signal }) });
}

export function usePlatformTenants(params: PlatformTenantParams) {
  return useQuery({
    queryKey: platformKeys.tenants(params),
    queryFn: ({ signal }) => api.get<Paginated<PlatformTenantDto>>('/platform/tenants', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useUpdatePlatformTenant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...b }: UpdatePlatformTenantInput & { id: string }) => api.patch<PlatformTenantDto>(`/platform/tenants/${id}`, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: platformKeys.all }),
  });
}

export function usePlatformPlans() {
  return useQuery({ queryKey: platformKeys.plans(), queryFn: ({ signal }) => api.get<PlanDto[]>('/platform/plans', { signal }) });
}

export function useUpdatePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...b }: UpdatePlanInput & { id: string }) => api.patch<PlanDto>(`/platform/plans/${id}`, b),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: platformKeys.all }), qc.invalidateQueries({ queryKey: ['plans'] })]),
  });
}

export function usePlatformAuditLogs(page: number) {
  return useQuery({
    queryKey: platformKeys.audit(page),
    queryFn: ({ signal }) => api.get<Paginated<PlatformAuditLogDto>>('/platform/audit-logs', { query: { page, pageSize: 20 }, signal }),
    placeholderData: keepPreviousData,
  });
}
