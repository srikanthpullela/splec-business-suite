import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ClientDto,
  CreateExpenseInput,
  CreateInvoiceInput,
  ExpenseDto,
  ExpenseSummaryDto,
  FinanceSummaryDto,
  InvoiceDetailDto,
  InvoiceListDto,
  InvoiceStatsDto,
  NextInvoiceNumberDto,
  Paginated,
  PaymentDto,
  ProjectDto,
  RecordPaymentInput,
  UpdateExpenseInput,
  UpdateInvoiceInput,
} from '@splec/shared';
import { api, type QueryValue } from '@/lib/api';

type Params = Record<string, QueryValue>;

export const financeKeys = {
  all: ['finance'] as const,
  invoices: ['finance', 'invoices'] as const,
  invoiceList: (p: Params) => ['finance', 'invoices', 'list', p] as const,
  invoiceStats: ['finance', 'invoices', 'stats'] as const,
  invoice: (id: string) => ['finance', 'invoices', 'detail', id] as const,
  nextNumber: ['finance', 'invoices', 'next-number'] as const,
  payments: ['finance', 'payments'] as const,
  paymentList: (p: Params) => ['finance', 'payments', p] as const,
  expenses: ['finance', 'expenses'] as const,
  expenseList: (p: Params) => ['finance', 'expenses', p] as const,
  summary: (p: Params) => ['finance', 'summary', p] as const,
};

// ───────── Invoices ─────────

export function useInvoices(params: Params, enabled = true) {
  return useQuery({
    queryKey: financeKeys.invoiceList(params),
    queryFn: ({ signal }) => api.get<Paginated<InvoiceListDto>>('/invoices', { query: params, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useInvoiceStats() {
  return useQuery({ queryKey: financeKeys.invoiceStats, queryFn: ({ signal }) => api.get<InvoiceStatsDto>('/invoices/stats', { signal }) });
}

export function useInvoice(id: string | undefined) {
  return useQuery({
    queryKey: financeKeys.invoice(id ?? ''),
    queryFn: ({ signal }) => api.get<InvoiceDetailDto>(`/invoices/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useNextInvoiceNumber() {
  return useQuery({ queryKey: financeKeys.nextNumber, queryFn: ({ signal }) => api.get<NextInvoiceNumberDto>('/invoices/next-number', { signal }) });
}

/** Invalidates everything finance-related (lists, stats, summary) after a money movement. */
function useInvalidateFinance() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: financeKeys.all });
}

export function useCreateInvoice() {
  const invalidate = useInvalidateFinance();
  return useMutation({ mutationFn: (b: CreateInvoiceInput) => api.post<InvoiceDetailDto>('/invoices', b), onSuccess: invalidate });
}

export function useUpdateInvoice(id: string) {
  const invalidate = useInvalidateFinance();
  return useMutation({ mutationFn: (b: UpdateInvoiceInput) => api.patch<InvoiceDetailDto>(`/invoices/${id}`, b), onSuccess: invalidate });
}

export function useDeleteInvoice() {
  const invalidate = useInvalidateFinance();
  return useMutation({ mutationFn: (id: string) => api.delete(`/invoices/${id}`), onSuccess: invalidate });
}

export function useIssueInvoice() {
  const invalidate = useInvalidateFinance();
  return useMutation({ mutationFn: (id: string) => api.post<InvoiceDetailDto>(`/invoices/${id}/issue`), onSuccess: invalidate });
}

export function useCancelInvoice() {
  const invalidate = useInvalidateFinance();
  return useMutation({ mutationFn: (id: string) => api.post<InvoiceDetailDto>(`/invoices/${id}/cancel`), onSuccess: invalidate });
}

// ───────── Payments ─────────

export function usePayments(params: Params) {
  return useQuery({
    queryKey: financeKeys.paymentList(params),
    queryFn: ({ signal }) => api.get<Paginated<PaymentDto>>('/payments', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useRecordPayment() {
  const invalidate = useInvalidateFinance();
  return useMutation({ mutationFn: (b: RecordPaymentInput) => api.post<PaymentDto>('/payments', b), onSuccess: invalidate });
}

export function useRefundPayment() {
  const invalidate = useInvalidateFinance();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => api.post<PaymentDto>(`/payments/${id}/refund`, { reason }),
    onSuccess: invalidate,
  });
}

// ───────── Expenses ─────────

export function useExpenses(params: Params) {
  return useQuery({
    queryKey: financeKeys.expenseList(params),
    queryFn: ({ signal }) => api.get<Paginated<ExpenseDto>>('/expenses', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useSaveExpense() {
  const invalidate = useInvalidateFinance();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: CreateExpenseInput | UpdateExpenseInput }) =>
      id ? api.patch<ExpenseDto>(`/expenses/${id}`, body) : api.post<ExpenseDto>('/expenses', body),
    onSuccess: invalidate,
  });
}

export function useExpenseAction() {
  const invalidate = useInvalidateFinance();
  return useMutation({
    mutationFn: async ({ id, action, reason }: { id: string; action: 'approve' | 'reject' | 'mark-paid' | 'delete'; reason?: string }): Promise<ExpenseDto | null> => {
      if (action === 'delete') {
        await api.delete(`/expenses/${id}`);
        return null;
      }
      return api.post<ExpenseDto>(`/expenses/${id}/${action}`, action === 'reject' ? { reason } : undefined);
    },
    onSuccess: invalidate,
  });
}

// ───────── Reports ─────────

export function useFinanceSummary(params: { from?: string; to?: string }) {
  return useQuery({
    queryKey: financeKeys.summary(params),
    queryFn: ({ signal }) => api.get<FinanceSummaryDto>('/finance/summary', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

// ───────── Lookups owned by other modules (degrade gracefully) ─────────

export function useClientOptions(enabled = true) {
  return useQuery({
    queryKey: ['finance', 'lookup', 'clients'],
    queryFn: ({ signal }) => api.get<Paginated<ClientDto>>('/clients', { query: { pageSize: 100, sort: 'name' }, signal }),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export function useProjectOptions(clientId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['finance', 'lookup', 'projects', clientId ?? 'all'],
    queryFn: ({ signal }) => api.get<Paginated<ProjectDto>>('/projects', { query: { pageSize: 100, clientId }, signal }),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export function useExpenseSummary(params: Params) {
  return useQuery({
    queryKey: ['finance', 'expenses', 'summary', params],
    queryFn: ({ signal }) => api.get<ExpenseSummaryDto>('/expenses/summary', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Fetches every page of a list endpoint (for CSV export). Capped to protect the browser. */
export async function fetchAllPages<T>(path: string, query: Params, max = 5000): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; ; page++) {
    const res = await api.get<Paginated<T>>(path, { query: { ...query, page, pageSize: 100 } });
    out.push(...res.items);
    if (out.length >= res.total || res.items.length === 0 || out.length >= max) return out;
  }
}
