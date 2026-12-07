import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConnectIntegrationResultDto,
  CreateWebhookInput,
  IntegrationCatalogItemDto,
  IntegrationConnectionDto,
  Paginated,
  UpdateWebhookInput,
  WebhookDeliveryDto,
  WebhookEndpointDto,
  WebhookEndpointWithSecretDto,
  WebhookTestResultDto,
} from '@splec/shared';
import { api } from '@/lib/api';

export const integrationKeys = {
  all: ['integrations'] as const,
  catalog: () => ['integrations', 'catalog'] as const,
  connections: () => ['integrations', 'connections'] as const,
};

export const webhookKeys = {
  all: ['webhooks'] as const,
  list: () => ['webhooks', 'list'] as const,
  deliveries: (id: string, page: number, pageSize: number) => ['webhooks', id, 'deliveries', page, pageSize] as const,
};

export function useIntegrationCatalog() {
  return useQuery({ queryKey: integrationKeys.catalog(), queryFn: ({ signal }) => api.get<IntegrationCatalogItemDto[]>('/integrations/catalog', { signal }) });
}

export function useIntegrationConnections() {
  return useQuery({ queryKey: integrationKeys.connections(), queryFn: ({ signal }) => api.get<IntegrationConnectionDto[]>('/integrations/connections', { signal }) });
}

export function useConnectIntegration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => api.post<ConnectIntegrationResultDto>(`/integrations/${encodeURIComponent(provider)}/connect`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: integrationKeys.all }),
  });
}

export function useDisconnectIntegration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/integrations/connections/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: integrationKeys.all }),
  });
}

function useInvalidateWebhooks() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: webhookKeys.all }), qc.invalidateQueries({ queryKey: integrationKeys.all })]);
}

export function useWebhooks() {
  return useQuery({ queryKey: webhookKeys.list(), queryFn: ({ signal }) => api.get<WebhookEndpointDto[]>('/webhooks', { signal }) });
}

export function useCreateWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: (b: CreateWebhookInput) => api.post<WebhookEndpointWithSecretDto>('/webhooks', b), onSuccess: invalidate });
}

export function useUpdateWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({
    mutationFn: ({ id, ...b }: UpdateWebhookInput & { id: string }) => api.patch<WebhookEndpointDto>(`/webhooks/${id}`, b),
    onSuccess: invalidate,
  });
}

export function useDeleteWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: (id: string) => api.delete(`/webhooks/${id}`), onSuccess: invalidate });
}

export function useRotateWebhookSecret() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: (id: string) => api.post<WebhookEndpointWithSecretDto>(`/webhooks/${id}/rotate-secret`), onSuccess: invalidate });
}

export function useTestWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: (id: string) => api.post<WebhookTestResultDto>(`/webhooks/${id}/test`), onSuccess: invalidate });
}

export function useWebhookDeliveries(id: string | null, page: number, pageSize = 20) {
  return useQuery({
    queryKey: webhookKeys.deliveries(id ?? '', page, pageSize),
    queryFn: ({ signal }) => api.get<Paginated<WebhookDeliveryDto>>(`/webhooks/${id}/deliveries`, { query: { page, pageSize }, signal }),
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
}
