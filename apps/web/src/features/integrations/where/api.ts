import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConnectIntegrationResultDto, IntegrationConnectionDto } from '@splec/shared';
import { api } from '@/lib/api';

type Metrics = { version: 1; generated_at: string; profiles: number; active_trips: number; active_trip_memberships: number; active_trip_members: number };
type MetricsResult = { status: 'unconfigured' } | { status: 'ok'; stale: boolean; metrics: Metrics };

export function useWhereMetrics() {
  return useQuery({
    queryKey: ['where', 'metrics'],
    queryFn: ({ signal }) => api.get<MetricsResult>('/integrations/where/metrics', { signal }),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  });
}

export function useWhereStatus() {
  return useQuery({
    queryKey: ['where', 'status'],
    queryFn: ({ signal }) => api.get<{ connection: IntegrationConnectionDto | null }>('/integrations/where/status', { signal }),
  });
}

export function useWhereConnect() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectRef: string; secret: string }) => api.post<ConnectIntegrationResultDto>('/integrations/where/connect', input),
    onSuccess: async () => { await qc.cancelQueries({ queryKey: ['where', 'metrics'] }); qc.removeQueries({ queryKey: ['where', 'metrics'] }); await Promise.all([qc.invalidateQueries({ queryKey: ['where'] }), qc.invalidateQueries({ queryKey: ['integrations'] })]); },
  });
}

export function useWhereDisconnect() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/integrations/connections/${id}`),
    onSuccess: async () => { await qc.cancelQueries({ queryKey: ['where', 'metrics'] }); qc.setQueryData<MetricsResult>(['where', 'metrics'], { status: 'unconfigured' }); await Promise.all([qc.invalidateQueries({ queryKey: ['where'] }), qc.invalidateQueries({ queryKey: ['integrations'] })]); },
  });
}
