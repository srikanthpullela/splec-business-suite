import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateMilestoneInput,
  CreateProjectFormValues,
  EmployeeOptionDto,
  MemberRef,
  MilestoneDto,
  Paginated,
  ProjectDetailDto,
  ProjectDto,
  ProjectHealthDto,
  ProjectMemberDto,
  ProjectMemberInput,
  ProjectSummaryDto,
  UpdateMilestoneInput,
  UpdateProjectInput,
  UpdateProjectMemberInput,
} from '@splec/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export interface ProjectListParams {
  page: number;
  pageSize: number;
  q?: string;
  sort?: string;
  status?: string;
  clientId?: string;
  managerId?: string;
}

export interface MilestoneListParams {
  page?: number;
  pageSize?: number;
  q?: string;
  status?: string;
  projectId?: string;
  dueBefore?: string;
  overdue?: boolean;
}

export const projectKeys = {
  all: ['projects'] as const,
  list: (p: ProjectListParams) => ['projects', 'list', p] as const,
  summary: ['projects', 'summary'] as const,
  detail: (id: string) => ['projects', 'detail', id] as const,
  health: (id: string) => ['projects', 'health', id] as const,
  options: ['projects', 'options'] as const,
  milestones: ['milestones'] as const,
  projectMilestones: (projectId: string) => ['milestones', 'project', projectId] as const,
  milestoneList: (p: MilestoneListParams) => ['milestones', 'list', p] as const,
  members: ['delivery', 'member-options'] as const,
  clients: ['delivery', 'client-options'] as const,
};

// ───────────── Projects ─────────────

export function useProjects(params: ProjectListParams) {
  return useQuery({
    queryKey: projectKeys.list(params),
    queryFn: ({ signal }) => api.get<Paginated<ProjectDto>>('/projects', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Lightweight list of visible projects for pickers (first 100, most recently updated). */
export function useProjectOptions(enabled = true) {
  return useQuery({
    queryKey: projectKeys.options,
    queryFn: ({ signal }) => api.get<Paginated<ProjectDto>>('/projects', { query: { pageSize: 100, sort: 'name' }, signal }).then((r) => r.items),
    staleTime: 60_000,
    enabled,
  });
}

export function useProjectSummary() {
  return useQuery({ queryKey: projectKeys.summary, queryFn: ({ signal }) => api.get<ProjectSummaryDto>('/projects/summary', { signal }) });
}

export function useProject(id: string | undefined) {
  return useQuery({
    queryKey: projectKeys.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<ProjectDetailDto>(`/projects/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useProjectHealth(id: string | undefined) {
  return useQuery({
    queryKey: projectKeys.health(id ?? ''),
    queryFn: ({ signal }) => api.get<ProjectHealthDto>(`/projects/${id}/health`, { signal }),
    enabled: !!id,
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProjectFormValues) => api.post<ProjectDetailDto>('/projects', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

export function useUpdateProject(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateProjectInput) => api.patch<ProjectDetailDto>(`/projects/${id}`, body),
    onSuccess: (data) => {
      qc.setQueryData(projectKeys.detail(id), data);
      void qc.invalidateQueries({ queryKey: projectKeys.all });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/projects/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.all });
      void qc.invalidateQueries({ queryKey: projectKeys.milestones });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

// ───────────── Team ─────────────

function useInvalidateProject(projectId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
    void qc.invalidateQueries({ queryKey: ['projects', 'list'] });
  };
}

export function useAddProjectMember(projectId: string) {
  const done = useInvalidateProject(projectId);
  return useMutation({ mutationFn: (body: ProjectMemberInput) => api.post<ProjectMemberDto[]>(`/projects/${projectId}/members`, body), onSuccess: done });
}

export function useUpdateProjectMember(projectId: string) {
  const done = useInvalidateProject(projectId);
  return useMutation({
    mutationFn: ({ membershipId, ...body }: UpdateProjectMemberInput & { membershipId: string }) => api.patch<ProjectMemberDto[]>(`/projects/${projectId}/members/${membershipId}`, body),
    onSuccess: done,
  });
}

export function useRemoveProjectMember(projectId: string) {
  const done = useInvalidateProject(projectId);
  return useMutation({ mutationFn: (membershipId: string) => api.delete<void>(`/projects/${projectId}/members/${membershipId}`), onSuccess: done });
}

// ───────────── Milestones ─────────────

export function useProjectMilestones(projectId: string | undefined) {
  return useQuery({
    queryKey: projectKeys.projectMilestones(projectId ?? ''),
    queryFn: ({ signal }) => api.get<MilestoneDto[]>(`/projects/${projectId}/milestones`, { signal }),
    enabled: !!projectId,
  });
}

export function useMilestones(params: MilestoneListParams) {
  return useQuery({
    queryKey: projectKeys.milestoneList(params),
    queryFn: ({ signal }) => api.get<Paginated<MilestoneDto>>('/milestones', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

function useInvalidateMilestones() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: projectKeys.milestones });
    void qc.invalidateQueries({ queryKey: projectKeys.all });
  };
}

export function useCreateMilestone(projectId: string) {
  const done = useInvalidateMilestones();
  return useMutation({ mutationFn: (body: CreateMilestoneInput) => api.post<MilestoneDto>(`/projects/${projectId}/milestones`, body), onSuccess: done });
}

export function useUpdateMilestone() {
  const done = useInvalidateMilestones();
  return useMutation({ mutationFn: ({ id, ...body }: UpdateMilestoneInput & { id: string }) => api.patch<MilestoneDto>(`/milestones/${id}`, body), onSuccess: done });
}

export function useDeleteMilestone() {
  const done = useInvalidateMilestones();
  return useMutation({ mutationFn: (id: string) => api.delete<void>(`/milestones/${id}`), onSuccess: done });
}

// ───────────── Pickers (other modules — degrade gracefully) ─────────────

export interface MemberOption {
  membershipId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}

/**
 * Active company members for manager/assignee pickers. Falls back to just the current user
 * when the people directory is unavailable.
 */
export function useMemberOptions(): { options: MemberOption[]; isLoading: boolean; degraded: boolean } {
  const { session } = useAuth();
  const q = useQuery({
    queryKey: projectKeys.members,
    queryFn: ({ signal }) => api.get<EmployeeOptionDto[]>('/employees/options', { signal }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (q.data) return { options: q.data, isLoading: false, degraded: false };
  const self: MemberOption[] =
    session?.membership && session.user
      ? [{ membershipId: session.membership.id, name: `${session.user.firstName} ${session.user.lastName}`.trim(), email: session.user.email, avatarUrl: session.user.avatarUrl }]
      : [];
  return { options: self, isLoading: q.isLoading, degraded: q.isError };
}

/** Merges people already referenced (e.g. current assignee) into picker options so selects never lose values. */
export function withMembers(options: MemberOption[], ...refs: (MemberRef | null | undefined)[]): MemberOption[] {
  const out = [...options];
  for (const r of refs) if (r && !out.some((o) => o.membershipId === r.membershipId)) out.push({ membershipId: r.membershipId, name: r.name, email: r.email, avatarUrl: r.avatarUrl });
  return out;
}

export interface ClientOption {
  id: string;
  name: string;
}

export function useClientOptions() {
  const { can } = useAuth();
  const allowed = can('clients.view');
  const q = useQuery({
    queryKey: projectKeys.clients,
    queryFn: ({ signal }) => api.get<Paginated<ClientOption>>('/clients', { query: { pageSize: 100, sort: 'name' }, signal }).then((r) => r.items.map((c) => ({ id: c.id, name: c.name }))),
    staleTime: 5 * 60_000,
    retry: false,
    enabled: allowed,
  });
  return { options: q.data ?? [], isLoading: allowed && q.isLoading, unavailable: !allowed || q.isError };
}
