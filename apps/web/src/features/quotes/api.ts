import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConvertQuotationInput,
  CreateQuotationInput,
  LeadDetailDto,
  MarkQuotationInput,
  NextQuotationNumberDto,
  Paginated,
  QuotationDetailDto,
  QuotationInvoiceConversionDto,
  QuotationListDto,
  QuotationProjectConversionDto,
  QuotationShareLinkResultDto,
  QuotationStatsDto,
  SendQuotationInput,
  SendQuotationResultDto,
  UpdateQuotationInput,
} from '@splec/shared';
import { api, type QueryValue } from '@/lib/api';

type Params = Record<string, QueryValue>;

export const quoteKeys = {
  all: ['quotations'] as const,
  list: (p: Params) => ['quotations', 'list', p] as const,
  stats: ['quotations', 'stats'] as const,
  detail: (id: string) => ['quotations', 'detail', id] as const,
  nextNumber: ['quotations', 'next-number'] as const,
};

export function useQuotations(params: Params) {
  return useQuery({
    queryKey: quoteKeys.list(params),
    queryFn: ({ signal }) => api.get<Paginated<QuotationListDto>>('/quotations', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useQuotationStats() {
  return useQuery({
    queryKey: quoteKeys.stats,
    queryFn: ({ signal }) => api.get<QuotationStatsDto>('/quotations/stats', { signal }),
  });
}

export function useQuotation(id: string | undefined) {
  return useQuery({
    queryKey: quoteKeys.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<QuotationDetailDto>(`/quotations/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useNextQuotationNumber(enabled = true) {
  return useQuery({
    queryKey: quoteKeys.nextNumber,
    queryFn: ({ signal }) => api.get<NextQuotationNumberDto>('/quotations/next-number', { signal }),
    enabled,
  });
}

/** Optional lead lookup used to prefill a proposal from `?leadId=` (degrades gracefully without CRM access). */
export function useLeadForQuote(leadId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['quotations', 'lead', leadId ?? ''],
    queryFn: ({ signal }) => api.get<LeadDetailDto>(`/leads/${leadId}`, { signal }),
    enabled: enabled && !!leadId,
    retry: false,
    staleTime: 60_000,
  });
}

/** Quotation changes can touch invoices, projects and notifications too — refresh what depends on them. */
function useInvalidate() {
  const qc = useQueryClient();
  return (extra: readonly (readonly unknown[])[] = []) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: quoteKeys.all }),
      ...extra.map((k) => qc.invalidateQueries({ queryKey: k })),
    ]);
}

export function useCreateQuotation() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (b: CreateQuotationInput) => api.post<QuotationDetailDto>('/quotations', b),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateQuotation(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (b: UpdateQuotationInput) => api.patch<QuotationDetailDto>(`/quotations/${id}`, b),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteQuotation() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/quotations/${id}`),
    onSuccess: () => invalidate(),
  });
}

export function useSendQuotation() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...body }: SendQuotationInput & { id: string }) =>
      api.post<SendQuotationResultDto>(`/quotations/${id}/send`, body),
    onSuccess: () => invalidate(),
  });
}

export function useCreateShareLink() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<QuotationShareLinkResultDto>(`/quotations/${id}/share-link`),
    onSuccess: () => invalidate(),
  });
}

export function useRevokeShareLink() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/quotations/${id}/share-link`),
    onSuccess: () => invalidate(),
  });
}

export function useMarkQuotation() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...body }: MarkQuotationInput & { id: string }) =>
      api.post<QuotationDetailDto>(`/quotations/${id}/mark`, body),
    onSuccess: () => invalidate([['notifications']]),
  });
}

export function useReviseQuotation() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<QuotationDetailDto>(`/quotations/${id}/revise`),
    onSuccess: () => invalidate(),
  });
}

export function useConvertToInvoice() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...body }: ConvertQuotationInput & { id: string }) =>
      api.post<QuotationInvoiceConversionDto>(`/quotations/${id}/convert-to-invoice`, body),
    onSuccess: () => invalidate([['finance']]),
  });
}

export function useConvertToProject() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...body }: ConvertQuotationInput & { id: string }) =>
      api.post<QuotationProjectConversionDto>(`/quotations/${id}/convert-to-project`, body),
    onSuccess: () => invalidate([['projects']]),
  });
}
