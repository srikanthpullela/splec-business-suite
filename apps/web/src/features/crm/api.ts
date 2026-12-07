import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ClientContactDto,
  ClientContactInput,
  ClientDetailDto,
  ClientDto,
  ConvertLeadInput,
  ConvertLeadResultDto,
  CreateClientInput,
  CreateLeadInput,
  CrmActivityDto,
  CrmActivityInput,
  CrmAnalyticsDto,
  DuplicateClientDto,
  EmployeeOptionDto,
  InvoiceListDto,
  LeadBoardDto,
  LeadDetailDto,
  LeadDto,
  MoveLeadInput,
  Paginated,
  PipelineStageDto,
  PipelineStageInput,
  ProjectDto,
  UpdateClientContactInput,
  UpdateClientInput,
  UpdateLeadInput,
  UpdatePipelineStageInput,
} from '@splec/shared';
import { api } from '@/lib/api';

export interface LeadFilters {
  q?: string;
  stageId?: string;
  assignedToId?: string;
  source?: string;
  followUpDue?: boolean;
}

export interface LeadListParams extends LeadFilters {
  page: number;
  pageSize: number;
  sort?: string;
}

export interface ClientListParams {
  page: number;
  pageSize: number;
  q?: string;
  sort?: string;
  status?: string;
  ownerId?: string;
}

export const crmKeys = {
  all: ['crm'] as const,
  stages: () => ['crm', 'stages'] as const,
  leads: () => ['crm', 'leads'] as const,
  leadList: (p: LeadListParams) => ['crm', 'leads', 'list', p] as const,
  board: (f: LeadFilters) => ['crm', 'leads', 'board', f] as const,
  lead: (id: string) => ['crm', 'leads', 'detail', id] as const,
  leadActivities: (id: string) => ['crm', 'leads', 'activities', id] as const,
  duplicates: (id: string) => ['crm', 'leads', 'duplicates', id] as const,
  analytics: () => ['crm', 'analytics'] as const,
  clients: () => ['crm', 'clients'] as const,
  clientList: (p: ClientListParams) => ['crm', 'clients', 'list', p] as const,
  client: (id: string) => ['crm', 'clients', 'detail', id] as const,
  contacts: (id: string) => ['crm', 'clients', 'contacts', id] as const,
  clientActivities: (id: string) => ['crm', 'clients', 'activities', id] as const,
  clientProjects: (id: string) => ['crm', 'clients', 'projects', id] as const,
  clientInvoices: (id: string) => ['crm', 'clients', 'invoices', id] as const,
  members: () => ['crm', 'members'] as const,
};

// ───────────── shared ─────────────

/** Active company members for assignee / owner pickers. */
export function useMemberOptions(enabled = true) {
  return useQuery({
    queryKey: crmKeys.members(),
    queryFn: ({ signal }) => api.get<EmployeeOptionDto[]>('/employees/options', { signal }),
    staleTime: 5 * 60_000,
    enabled,
  });
}

// ───────────── pipeline ─────────────

export function usePipelineStages() {
  return useQuery({
    queryKey: crmKeys.stages(),
    queryFn: ({ signal }) => api.get<PipelineStageDto[]>('/pipeline/stages', { signal }),
  });
}

function useInvalidateLeads() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: crmKeys.stages() }),
      qc.invalidateQueries({ queryKey: crmKeys.leads() }),
      qc.invalidateQueries({ queryKey: crmKeys.analytics() }),
    ]);
}

export function useCreateStage() {
  const invalidate = useInvalidateLeads();
  return useMutation({ mutationFn: (b: PipelineStageInput) => api.post<PipelineStageDto>('/pipeline/stages', b), onSuccess: invalidate });
}

export function useUpdateStage() {
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: ({ id, ...b }: UpdatePipelineStageInput & { id: string }) => api.patch<PipelineStageDto>(`/pipeline/stages/${id}`, b),
    onSuccess: invalidate,
  });
}

export function useReorderStages() {
  const invalidate = useInvalidateLeads();
  return useMutation({ mutationFn: (ids: string[]) => api.post<PipelineStageDto[]>('/pipeline/stages/reorder', { ids }), onSuccess: invalidate });
}

export function useDeleteStage() {
  const invalidate = useInvalidateLeads();
  return useMutation({ mutationFn: (id: string) => api.delete(`/pipeline/stages/${id}`), onSuccess: invalidate });
}

// ───────────── leads ─────────────

export function useLeads(params: LeadListParams, enabled = true) {
  return useQuery({
    queryKey: crmKeys.leadList(params),
    queryFn: ({ signal }) => api.get<Paginated<LeadDto>>('/leads', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useLeadBoard(filters: LeadFilters, enabled = true) {
  return useQuery({
    queryKey: crmKeys.board(filters),
    queryFn: ({ signal }) => api.get<LeadBoardDto>('/leads/board', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useLead(id: string) {
  return useQuery({ queryKey: crmKeys.lead(id), queryFn: ({ signal }) => api.get<LeadDetailDto>(`/leads/${id}`, { signal }) });
}

export function useCreateLead() {
  const invalidate = useInvalidateLeads();
  return useMutation({ mutationFn: (b: CreateLeadInput) => api.post<LeadDto>('/leads', b), onSuccess: invalidate });
}

export function useUpdateLead(id: string) {
  const invalidate = useInvalidateLeads();
  return useMutation({ mutationFn: (b: UpdateLeadInput) => api.patch<LeadDto>(`/leads/${id}`, b), onSuccess: invalidate });
}

export function useDeleteLead() {
  const invalidate = useInvalidateLeads();
  return useMutation({ mutationFn: (id: string) => api.delete(`/leads/${id}`), onSuccess: invalidate });
}

export type MoveLeadVars = Pick<MoveLeadInput, 'stageId' | 'position'> & { id: string; lostReason?: string | null };

/** Plain move mutation (detail page). The board implements its own optimistic variant. */
export function useMoveLead() {
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: ({ id, ...b }: MoveLeadVars) => api.post<LeadDto>(`/leads/${id}/move`, b),
    onSettled: invalidate,
  });
}

export function moveLeadRequest({ id, ...b }: MoveLeadVars) {
  return api.post<LeadDto>(`/leads/${id}/move`, b);
}

export function useConvertLead(id: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: (b: Partial<ConvertLeadInput>) => api.post<ConvertLeadResultDto>(`/leads/${id}/convert`, b),
    onSuccess: () => Promise.all([invalidate(), qc.invalidateQueries({ queryKey: crmKeys.clients() })]),
  });
}

export function useLeadDuplicates(id: string, enabled: boolean) {
  return useQuery({
    queryKey: crmKeys.duplicates(id),
    queryFn: ({ signal }) => api.get<DuplicateClientDto[]>(`/leads/${id}/duplicates`, { signal }),
    enabled,
  });
}

export function useLeadActivities(id: string) {
  return useQuery({
    queryKey: crmKeys.leadActivities(id),
    queryFn: ({ signal }) => api.get<Paginated<CrmActivityDto>>(`/leads/${id}/activities`, { query: { pageSize: 100 }, signal }),
  });
}

export function useAddLeadActivity(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: CrmActivityInput) => api.post<CrmActivityDto>(`/leads/${id}/activities`, b),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: crmKeys.leadActivities(id) }), qc.invalidateQueries({ queryKey: crmKeys.lead(id) })]),
  });
}

export function useCrmAnalytics() {
  return useQuery({ queryKey: crmKeys.analytics(), queryFn: ({ signal }) => api.get<CrmAnalyticsDto>('/crm/analytics', { signal }) });
}

// ───────────── clients ─────────────

export function useClients(params: ClientListParams) {
  return useQuery({
    queryKey: crmKeys.clientList(params),
    queryFn: ({ signal }) => api.get<Paginated<ClientDto>>('/clients', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useClient(id: string) {
  return useQuery({ queryKey: crmKeys.client(id), queryFn: ({ signal }) => api.get<ClientDetailDto>(`/clients/${id}`, { signal }) });
}

export function useCreateClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: CreateClientInput) => api.post<ClientDto>('/clients', b),
    onSuccess: () => qc.invalidateQueries({ queryKey: crmKeys.clients() }),
  });
}

export function useUpdateClient(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: UpdateClientInput) => api.patch<ClientDto>(`/clients/${id}`, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: crmKeys.clients() }),
  });
}

export function useDeleteClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/clients/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: crmKeys.clients() }),
  });
}

export function useClientContacts(id: string) {
  return useQuery({ queryKey: crmKeys.contacts(id), queryFn: ({ signal }) => api.get<ClientContactDto[]>(`/clients/${id}/contacts`, { signal }) });
}

export function useSaveContact(clientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ contactId, ...b }: (ClientContactInput | UpdateClientContactInput) & { contactId?: string }) =>
      contactId
        ? api.patch<ClientContactDto>(`/clients/${clientId}/contacts/${contactId}`, b)
        : api.post<ClientContactDto>(`/clients/${clientId}/contacts`, b),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: crmKeys.contacts(clientId) }), qc.invalidateQueries({ queryKey: crmKeys.client(clientId) })]),
  });
}

export function useDeleteContact(clientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (contactId: string) => api.delete(`/clients/${clientId}/contacts/${contactId}`),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: crmKeys.contacts(clientId) }), qc.invalidateQueries({ queryKey: crmKeys.client(clientId) })]),
  });
}

export function useClientActivities(id: string) {
  return useQuery({
    queryKey: crmKeys.clientActivities(id),
    queryFn: ({ signal }) => api.get<Paginated<CrmActivityDto>>(`/clients/${id}/activities`, { query: { pageSize: 100 }, signal }),
  });
}

export function useAddClientActivity(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: CrmActivityInput) => api.post<CrmActivityDto>(`/clients/${id}/activities`, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: crmKeys.clientActivities(id) }),
  });
}

/** Projects of a client (projects module). Errors are rendered gracefully by the caller. */
export function useClientProjects(id: string, enabled: boolean) {
  return useQuery({
    queryKey: crmKeys.clientProjects(id),
    queryFn: ({ signal }) => api.get<Paginated<ProjectDto>>('/projects', { query: { clientId: id, pageSize: 50 }, signal }),
    enabled,
    retry: false,
  });
}

/** Invoices of a client (finance module). */
export function useClientInvoices(id: string, enabled: boolean) {
  return useQuery({
    queryKey: crmKeys.clientInvoices(id),
    queryFn: ({ signal }) => api.get<Paginated<InvoiceListDto>>('/invoices', { query: { clientId: id, pageSize: 50 }, signal }),
    enabled,
    retry: false,
  });
}
