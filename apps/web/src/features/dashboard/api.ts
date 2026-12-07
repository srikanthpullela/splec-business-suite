import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DashboardLayout, DashboardSummaryDto } from '@splec/shared';
import { api } from '@/lib/api';

export const dashboardKeys = {
  all: ['dashboard'] as const,
  summary: (period: { from: string; to: string }) => ['dashboard', 'summary', period] as const,
  layout: () => ['dashboard', 'layout'] as const,
};

export function useDashboardSummary(period: { from: string; to: string }) {
  return useQuery({
    queryKey: dashboardKeys.summary(period),
    queryFn: ({ signal }) => api.get<DashboardSummaryDto>('/dashboard/summary', { query: period, signal }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useDashboardLayout() {
  return useQuery({
    queryKey: dashboardKeys.layout(),
    queryFn: ({ signal }) => api.get<DashboardLayout>('/dashboard/layout', { signal }),
    staleTime: Infinity,
  });
}

export function useSaveDashboardLayout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (layout: DashboardLayout) => api.put<DashboardLayout>('/dashboard/layout', layout),
    onMutate: async (layout) => {
      await qc.cancelQueries({ queryKey: dashboardKeys.layout() });
      const previous = qc.getQueryData<DashboardLayout>(dashboardKeys.layout());
      qc.setQueryData(dashboardKeys.layout(), layout);
      return { previous };
    },
    onError: (_err, _layout, ctx) => {
      if (ctx?.previous) qc.setQueryData(dashboardKeys.layout(), ctx.previous);
    },
    onSuccess: (layout) => qc.setQueryData(dashboardKeys.layout(), layout),
  });
}
