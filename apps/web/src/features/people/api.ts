import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BranchDto,
  BranchInput,
  CompanyProfileDto,
  CreateInvitationInput,
  CreateInvitationResponse,
  DeactivateEmployeeInput,
  DepartmentDto,
  DepartmentInput,
  EmployeeDetailDto,
  EmployeeDto,
  EmployeeOptionDto,
  InvitationDto,
  InvitationStatus,
  Paginated,
  PermissionGroup,
  RoleDto,
  RoleInput,
  UpdateBranchInput,
  UpdateCompanyProfileInput,
  UpdateDepartmentInput,
  UpdateEmployeeInput,
  UpdateRoleInput,
  WorkloadDto,
} from '@splec/shared';
import { api } from '@/lib/api';

export interface EmployeeListParams {
  page: number;
  pageSize: number;
  q?: string;
  sort?: string;
  departmentId?: string;
  roleId?: string;
  status?: 'ACTIVE' | 'SUSPENDED';
}

export const peopleKeys = {
  employees: ['employees'] as const,
  employeeList: (p: EmployeeListParams) => ['employees', 'list', p] as const,
  employeeOptions: ['employees', 'options'] as const,
  employee: (id: string) => ['employees', 'detail', id] as const,
  workload: (id: string) => ['employees', 'workload', id] as const,
  invitations: ['invitations'] as const,
  invitationList: (status?: InvitationStatus) => ['invitations', status ?? 'all'] as const,
  departments: ['departments'] as const,
  branches: ['branches'] as const,
  roles: ['roles'] as const,
  permissionCatalog: ['roles', 'permissions'] as const,
  company: ['company', 'profile'] as const,
};

// ───────────── Employees ─────────────

export function useEmployees(params: EmployeeListParams) {
  return useQuery({
    queryKey: peopleKeys.employeeList(params),
    queryFn: ({ signal }) => api.get<Paginated<EmployeeDto>>('/employees', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Active members for pickers (any member may call this). */
export function useEmployeeOptions(enabled = true) {
  return useQuery({
    queryKey: peopleKeys.employeeOptions,
    queryFn: ({ signal }) => api.get<EmployeeOptionDto[]>('/employees/options', { signal }),
    staleTime: 60_000,
    enabled,
  });
}

export function useEmployee(membershipId: string | undefined) {
  return useQuery({
    queryKey: peopleKeys.employee(membershipId ?? ''),
    queryFn: ({ signal }) => api.get<EmployeeDetailDto>(`/employees/${membershipId}`, { signal }),
    enabled: !!membershipId,
  });
}

export function useEmployeeWorkload(membershipId: string | undefined) {
  return useQuery({
    queryKey: peopleKeys.workload(membershipId ?? ''),
    queryFn: ({ signal }) => api.get<WorkloadDto>(`/employees/${membershipId}/workload`, { signal }),
    enabled: !!membershipId,
  });
}

function useInvalidatePeople() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: peopleKeys.employees }),
      qc.invalidateQueries({ queryKey: peopleKeys.departments }),
      qc.invalidateQueries({ queryKey: peopleKeys.roles }),
      qc.invalidateQueries({ queryKey: peopleKeys.invitations }),
    ]);
}

export function useUpdateEmployee(membershipId: string) {
  const invalidate = useInvalidatePeople();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateEmployeeInput) => api.patch<EmployeeDetailDto>(`/employees/${membershipId}`, body),
    onSuccess: (data) => {
      qc.setQueryData(peopleKeys.employee(membershipId), data);
      void invalidate();
    },
  });
}

export function useDeactivateEmployee(membershipId: string) {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (body: DeactivateEmployeeInput = {}) => api.post<EmployeeDetailDto>(`/employees/${membershipId}/deactivate`, body),
    onSuccess: () => invalidate(),
  });
}

export function useReactivateEmployee(membershipId: string) {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: () => api.post<EmployeeDetailDto>(`/employees/${membershipId}/reactivate`),
    onSuccess: () => invalidate(),
  });
}

// ───────────── Invitations ─────────────

export function useInvitations(status?: InvitationStatus) {
  return useQuery({
    queryKey: peopleKeys.invitationList(status),
    queryFn: ({ signal }) => api.get<InvitationDto[]>('/invitations', { query: { status }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useCreateInvitation() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (body: CreateInvitationInput) => api.post<CreateInvitationResponse>('/invitations', body),
    onSuccess: () => invalidate(),
  });
}

export function useRevokeInvitation() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (id: string) => api.post<InvitationDto>(`/invitations/${id}/revoke`),
    onSuccess: () => invalidate(),
  });
}

export function useResendInvitation() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (id: string) => api.post<CreateInvitationResponse>(`/invitations/${id}/resend`),
    onSuccess: () => invalidate(),
  });
}

// ───────────── Departments & branches ─────────────

export function useDepartments(enabled = true) {
  return useQuery({
    queryKey: peopleKeys.departments,
    queryFn: ({ signal }) => api.get<DepartmentDto[]>('/departments', { signal }),
    enabled,
  });
}

export function useSaveDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: DepartmentInput | UpdateDepartmentInput }) =>
      id ? api.patch<DepartmentDto>(`/departments/${id}`, body) : api.post<DepartmentDto>('/departments', body),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: peopleKeys.departments }), qc.invalidateQueries({ queryKey: peopleKeys.employees })]),
  });
}

export function useDeleteDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/departments/${id}`),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: peopleKeys.departments }), qc.invalidateQueries({ queryKey: peopleKeys.employees })]),
  });
}

export function useBranches(enabled = true) {
  return useQuery({
    queryKey: peopleKeys.branches,
    queryFn: ({ signal }) => api.get<BranchDto[]>('/branches', { signal }),
    enabled,
  });
}

export function useSaveBranch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: BranchInput | UpdateBranchInput }) =>
      id ? api.patch<BranchDto>(`/branches/${id}`, body) : api.post<BranchDto>('/branches', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: peopleKeys.branches }),
  });
}

export function useDeleteBranch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/branches/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: peopleKeys.branches }),
  });
}

// ───────────── Company profile ─────────────

export function useCompanyProfile() {
  return useQuery({
    queryKey: peopleKeys.company,
    queryFn: ({ signal }) => api.get<CompanyProfileDto>('/company/profile', { signal }),
  });
}

export function useUpdateCompanyProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateCompanyProfileInput) => api.patch<CompanyProfileDto>('/company/profile', body),
    onSuccess: (data) => qc.setQueryData(peopleKeys.company, data),
  });
}

// ───────────── Roles ─────────────

export function useRoles(enabled = true) {
  return useQuery({
    queryKey: peopleKeys.roles,
    queryFn: ({ signal }) => api.get<RoleDto[]>('/roles', { signal }),
    enabled,
  });
}

export function usePermissionCatalog() {
  return useQuery({
    queryKey: peopleKeys.permissionCatalog,
    queryFn: ({ signal }) => api.get<PermissionGroup[]>('/roles/permissions', { signal }),
    staleTime: Infinity,
  });
}

export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RoleInput) => api.post<RoleDto>('/roles', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: peopleKeys.roles }),
  });
}

export function useUpdateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateRoleInput }) => api.patch<RoleDto>(`/roles/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: peopleKeys.roles }),
  });
}

export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/roles/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: peopleKeys.roles }),
  });
}
