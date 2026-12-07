import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChangePlanInput, PlanDto, SubscriptionDto } from '@splec/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export const subscriptionKeys = {
  plans: ['plans'] as const,
  current: ['subscription'] as const,
};

export function usePlans() {
  return useQuery({ queryKey: subscriptionKeys.plans, queryFn: ({ signal }) => api.get<PlanDto[]>('/plans', { signal }), staleTime: 5 * 60_000 });
}

export function useSubscription() {
  return useQuery({ queryKey: subscriptionKeys.current, queryFn: ({ signal }) => api.get<SubscriptionDto>('/subscription', { signal }) });
}

export function useChangePlan() {
  const qc = useQueryClient();
  const { refreshSession } = useAuth();
  return useMutation({
    mutationFn: (b: ChangePlanInput) => api.post<SubscriptionDto>('/subscription/change-plan', b),
    onSuccess: async (data) => {
      qc.setQueryData(subscriptionKeys.current, data);
      // The shell shows the plan/trial badge from the session — keep it in sync.
      await refreshSession().catch(() => null);
    },
  });
}
