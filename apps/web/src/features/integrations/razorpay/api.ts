import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Paginated,
  PayLinkDto,
  PaymentOrderDto,
  PaymentOrderRefreshResultDto,
  RazorpayConnectInput,
  RazorpayConnectResultDto,
  RazorpayStatusDto,
} from '@splec/shared';
import { api } from '@/lib/api';
import { financeKeys } from '@/features/finance/api';
import { integrationKeys } from '../api';

export const razorpayKeys = {
  all: ['razorpay'] as const,
  status: () => ['razorpay', 'status'] as const,
  orders: (page: number, pageSize: number) => ['razorpay', 'orders', page, pageSize] as const,
};

export function useRazorpayStatus(enabled = true) {
  return useQuery({
    queryKey: razorpayKeys.status(),
    queryFn: ({ signal }) => api.get<RazorpayStatusDto>('/gateways/razorpay', { signal }),
    enabled,
  });
}

export function useRazorpayOrders(page: number, pageSize: number, enabled = true) {
  return useQuery({
    queryKey: razorpayKeys.orders(page, pageSize),
    queryFn: ({ signal }) =>
      api.get<Paginated<PaymentOrderDto>>('/gateways/razorpay/orders', { query: { page, pageSize }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

function useInvalidateRazorpay() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: razorpayKeys.all }),
      qc.invalidateQueries({ queryKey: integrationKeys.all }),
    ]);
}

/** Connects (or replaces the keys of) the company's Razorpay account via the generic integrations endpoint. */
export function useConnectRazorpay() {
  const invalidate = useInvalidateRazorpay();
  return useMutation({
    mutationFn: (body: RazorpayConnectInput) =>
      api.post<RazorpayConnectResultDto>('/integrations/razorpay/connect', body),
    onSuccess: invalidate,
  });
}

export function useDisconnectRazorpay() {
  const invalidate = useInvalidateRazorpay();
  return useMutation({
    mutationFn: (connectionId: string) => api.delete(`/integrations/connections/${connectionId}`),
    onSuccess: invalidate,
  });
}

/** Reconciliation: re-checks an order with Razorpay and records a missed capture. */
export function useRefreshPaymentOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) =>
      api.post<PaymentOrderRefreshResultDto>(`/gateways/razorpay/orders/${orderId}/refresh`),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: razorpayKeys.all }),
        qc.invalidateQueries({ queryKey: financeKeys.all }),
      ]),
  });
}

export function useCreatePayLink() {
  return useMutation({
    mutationFn: (invoiceId: string) => api.post<PayLinkDto>(`/invoices/${invoiceId}/pay-link`),
  });
}

export function useRevokePayLinks() {
  return useMutation({ mutationFn: (invoiceId: string) => api.delete(`/invoices/${invoiceId}/pay-links`) });
}
