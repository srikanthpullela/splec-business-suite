import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ClientPortalUsersDto,
  ClientQuotationDetailDto,
  ClientQuotationSummaryDto,
  CreateSupportRequestInput,
  InvitePortalUserInput,
  InvitePortalUserResponse,
  Paginated,
  PortalActivityDto,
  PortalAdminCommentDto,
  PortalAdminProjectDto,
  PortalAdminTaskDto,
  PortalClientSummaryDto,
  PortalCommentDto,
  PortalInvoiceDetailDto,
  PortalInvoiceDto,
  PortalMeDto,
  PortalPayLinkDto,
  PortalPaymentDto,
  PortalProjectDetailDto,
  PortalProjectDto,
  PortalQuoteResponseInput,
  PortalSupportRequestDto,
  PortalTaskDetailDto,
} from '@splec/shared';
import { api } from '@/lib/api';

// ───────────────────────────── Client portal (portal.access) ─────────────────────────────

export interface PortalInvoiceParams {
  page: number;
  pageSize: number;
  status?: 'open' | 'paid' | 'all';
}

export interface PortalSupportParams {
  page: number;
  pageSize: number;
  status?: 'open' | 'closed' | 'all';
}

export const portalKeys = {
  all: ['portal'] as const,
  me: () => ['portal', 'me'] as const,
  activity: (projectId?: string) => ['portal', 'activity', projectId ?? 'all'] as const,
  projects: () => ['portal', 'projects'] as const,
  project: (id: string) => ['portal', 'projects', id] as const,
  task: (id: string) => ['portal', 'task', id] as const,
  support: (p: PortalSupportParams) => ['portal', 'support', p] as const,
  invoices: (p: PortalInvoiceParams) => ['portal', 'invoices', p] as const,
  invoice: (id: string) => ['portal', 'invoice', id] as const,
  payments: (p: { page: number; pageSize: number }) => ['portal', 'payments', p] as const,
  quotes: () => ['portal', 'quotes'] as const,
  quote: (id: string) => ['portal', 'quote', id] as const,
};

export function usePortalMe() {
  return useQuery({
    queryKey: portalKeys.me(),
    queryFn: ({ signal }) => api.get<PortalMeDto>('/portal/me', { signal }),
    staleTime: 60_000,
  });
}

export function usePortalActivity(projectId?: string, limit = 12) {
  return useQuery({
    queryKey: [...portalKeys.activity(projectId), limit],
    queryFn: ({ signal }) => api.get<PortalActivityDto[]>('/portal/activity', { query: { projectId, limit }, signal }),
  });
}

export function usePortalProjects() {
  return useQuery({ queryKey: portalKeys.projects(), queryFn: ({ signal }) => api.get<PortalProjectDto[]>('/portal/projects', { signal }) });
}

export function usePortalProject(id: string | undefined) {
  return useQuery({
    queryKey: portalKeys.project(id ?? ''),
    queryFn: ({ signal }) => api.get<PortalProjectDetailDto>(`/portal/projects/${id}`, { signal }),
    enabled: !!id,
  });
}

export function usePortalTask(id: string | null | undefined) {
  return useQuery({
    queryKey: portalKeys.task(id ?? ''),
    queryFn: ({ signal }) => api.get<PortalTaskDetailDto>(`/portal/tasks/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useAddPortalComment(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => api.post<PortalCommentDto>(`/portal/tasks/${taskId}/comments`, { body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: portalKeys.task(taskId) });
      void qc.invalidateQueries({ queryKey: ['portal', 'projects'] });
      void qc.invalidateQueries({ queryKey: ['portal', 'support'] });
      void qc.invalidateQueries({ queryKey: ['portal', 'activity'] });
    },
  });
}

export function usePortalSupport(params: PortalSupportParams) {
  return useQuery({
    queryKey: portalKeys.support(params),
    queryFn: ({ signal }) => api.get<Paginated<PortalSupportRequestDto>>('/portal/support', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useCreateSupportRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateSupportRequestInput) => api.post<PortalSupportRequestDto>('/portal/support', body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['portal', 'support'] });
      void qc.invalidateQueries({ queryKey: portalKeys.me() });
    },
  });
}

export function usePortalInvoices(params: PortalInvoiceParams) {
  return useQuery({
    queryKey: portalKeys.invoices(params),
    queryFn: ({ signal }) => api.get<Paginated<PortalInvoiceDto>>('/portal/invoices', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function usePortalInvoice(id: string | undefined) {
  return useQuery({
    queryKey: portalKeys.invoice(id ?? ''),
    queryFn: ({ signal }) => api.get<PortalInvoiceDetailDto>(`/portal/invoices/${id}`, { signal }),
    enabled: !!id,
  });
}

export function usePortalPayments(params: { page: number; pageSize: number }) {
  return useQuery({
    queryKey: portalKeys.payments(params),
    queryFn: ({ signal }) => api.get<Paginated<PortalPaymentDto>>('/portal/payments', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function usePayLink() {
  return useMutation({ mutationFn: (invoiceId: string) => api.post<PortalPayLinkDto>(`/portal/invoices/${invoiceId}/pay-link`) });
}

export function usePortalQuotes(enabled = true) {
  return useQuery({
    queryKey: portalKeys.quotes(),
    queryFn: ({ signal }) => api.get<ClientQuotationSummaryDto[]>('/portal/quotations', { signal }),
    enabled,
  });
}

export function usePortalQuote(id: string | undefined) {
  return useQuery({
    queryKey: portalKeys.quote(id ?? ''),
    queryFn: ({ signal }) => api.get<ClientQuotationDetailDto>(`/portal/quotations/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useRespondToQuote(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PortalQuoteResponseInput) => api.post<unknown>(`/portal/quotations/${id}/respond`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: portalKeys.quote(id) });
      void qc.invalidateQueries({ queryKey: portalKeys.quotes() });
      void qc.invalidateQueries({ queryKey: portalKeys.me() });
    },
  });
}

// ───────────────────────────── Staff side (portal.manage, projects/tasks.update) ─────────────────────────────

export const portalAdminKeys = {
  all: ['portal-admin'] as const,
  clients: (q?: string) => ['portal-admin', 'clients', q ?? ''] as const,
  users: (clientId: string) => ['portal-admin', 'users', clientId] as const,
  projects: (clientId?: string) => ['portal-admin', 'projects', clientId ?? 'all'] as const,
  task: (taskId: string) => ['portal-admin', 'task', taskId] as const,
  thread: (taskId: string) => ['portal-admin', 'thread', taskId] as const,
};

export function usePortalClients(q?: string, enabled = true) {
  return useQuery({
    queryKey: portalAdminKeys.clients(q),
    queryFn: ({ signal }) => api.get<PortalClientSummaryDto[]>('/portal-admin/clients', { query: { q }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useClientPortalUsers(clientId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: portalAdminKeys.users(clientId ?? ''),
    queryFn: ({ signal }) => api.get<ClientPortalUsersDto>(`/clients/${clientId}/portal-users`, { signal }),
    enabled: !!clientId && enabled,
  });
}

function useInvalidatePortalAdmin() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: portalAdminKeys.all });
}

export function useInvitePortalUser() {
  const done = useInvalidatePortalAdmin();
  return useMutation({
    mutationFn: ({ clientId, ...body }: InvitePortalUserInput & { clientId: string }) =>
      api.post<InvitePortalUserResponse>(`/clients/${clientId}/portal-users`, body),
    onSuccess: done,
  });
}

export function useRevokePortalUser() {
  const done = useInvalidatePortalAdmin();
  return useMutation({
    mutationFn: ({ clientId, membershipId }: { clientId: string; membershipId: string }) =>
      api.delete<void>(`/clients/${clientId}/portal-users/${membershipId}`),
    onSuccess: done,
  });
}

export function useResendPortalInvitation() {
  const done = useInvalidatePortalAdmin();
  return useMutation({
    mutationFn: ({ clientId, invitationId }: { clientId: string; invitationId: string }) =>
      api.post<InvitePortalUserResponse>(`/clients/${clientId}/portal-invitations/${invitationId}/resend`),
    onSuccess: done,
  });
}

export function useRevokePortalInvitation() {
  const done = useInvalidatePortalAdmin();
  return useMutation({
    mutationFn: ({ clientId, invitationId }: { clientId: string; invitationId: string }) =>
      api.delete<void>(`/clients/${clientId}/portal-invitations/${invitationId}`),
    onSuccess: done,
  });
}

export function usePortalAdminProjects(clientId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: portalAdminKeys.projects(clientId),
    queryFn: ({ signal }) => api.get<PortalAdminProjectDto[]>('/portal-admin/projects', { query: { clientId }, signal }),
    enabled,
  });
}

export function useUpdateProjectPortalVisibility() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, clientPortalVisible }: { id: string; clientPortalVisible: boolean }) =>
      api.patch<PortalAdminProjectDto>(`/portal-admin/projects/${id}`, { clientPortalVisible }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: portalAdminKeys.all });
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function usePortalAdminTask(taskId: string, enabled = true) {
  return useQuery({
    queryKey: portalAdminKeys.task(taskId),
    queryFn: ({ signal }) => api.get<PortalAdminTaskDto>(`/portal-admin/tasks/${taskId}`, { signal }),
    enabled,
  });
}

export function useUpdateTaskClientVisibility(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (clientVisible: boolean) => api.patch<PortalAdminTaskDto>(`/portal-admin/tasks/${taskId}`, { clientVisible }),
    onSuccess: (data) => {
      qc.setQueryData(portalAdminKeys.task(taskId), data);
      void qc.invalidateQueries({ queryKey: ['tasks', 'activity', taskId] });
      void qc.invalidateQueries({ queryKey: portalAdminKeys.projects() });
    },
  });
}

export function useClientThread(taskId: string, enabled = true) {
  return useQuery({
    queryKey: portalAdminKeys.thread(taskId),
    queryFn: ({ signal }) => api.get<PortalAdminCommentDto[]>(`/portal-admin/tasks/${taskId}/comments`, { signal }),
    enabled,
  });
}

export function useReplyToClient(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => api.post<PortalAdminCommentDto>(`/portal-admin/tasks/${taskId}/comments`, { body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: portalAdminKeys.thread(taskId) });
      void qc.invalidateQueries({ queryKey: ['tasks', 'comments', taskId] });
      void qc.invalidateQueries({ queryKey: ['tasks', 'activity', taskId] });
    },
  });
}
