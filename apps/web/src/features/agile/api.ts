import { useEffect } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  AgileTaskListDto,
  CompleteSprintInput,
  CreateReleaseFormValues,
  CreateSprintFormValues,
  Paginated,
  ReleaseActionFormValues,
  ReleaseDetailDto,
  ReleaseDto,
  SprintBurndownDto,
  SprintCompletionDto,
  SprintDetailDto,
  SprintDto,
  StartSprintFormValues,
  UpdateReleaseFormValues,
  UpdateSprintFormValues,
  VelocityDto,
} from '@splec/shared';
import { api } from '@/lib/api';

export interface SprintListParams {
  projectId?: string;
  /** Comma separated statuses, e.g. `PLANNED,ACTIVE`. */
  status?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface BacklogParams {
  projectId: string;
  status?: string;
  q?: string;
  limit?: number;
}

export interface ReleaseListParams {
  projectId?: string;
  status?: string;
  q?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}

export const agileKeys = {
  sprints: ['sprints'] as const,
  sprintList: (p: SprintListParams) => ['sprints', 'list', p] as const,
  sprint: (id: string) => ['sprints', 'detail', id] as const,
  burndown: (id: string) => ['sprints', 'burndown', id] as const,
  backlog: (p: BacklogParams) => ['sprints', 'backlog', p] as const,
  velocity: (projectId: string, limit: number) => ['sprints', 'velocity', projectId, limit] as const,
  releases: ['releases'] as const,
  releaseList: (p: ReleaseListParams) => ['releases', 'list', p] as const,
  release: (id: string) => ['releases', 'detail', id] as const,
  candidates: (id: string, q: string) => ['releases', 'candidates', id, q] as const,
};

/** Mutations of this module carry this key so the task-change sync below can skip them. */
const AGILE_MUTATION = ['agile'] as const;

/**
 * Sprint/release changes move tasks (sprint membership, BACKLOG → To do) and change project boards.
 * Resolves once the agile views have refetched, so callers can drop optimistic state without flicker.
 */
function invalidateAgile(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['tasks'] });
  void qc.invalidateQueries({ queryKey: ['projects'] });
  return Promise.all([
    qc.invalidateQueries({ queryKey: agileKeys.sprints }),
    qc.invalidateQueries({ queryKey: agileKeys.releases }),
  ]);
}

/**
 * Keeps sprint/release views fresh when tasks change elsewhere on the page (task drawer edits,
 * board moves, quick actions) — those mutations live in the tasks feature and only invalidate task queries.
 */
export function useAgileTaskSync() {
  const qc = useQueryClient();
  useEffect(
    () =>
      qc.getMutationCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        if (event.mutation.options.mutationKey?.[0] === AGILE_MUTATION[0]) return;
        void qc.invalidateQueries({ queryKey: agileKeys.sprints });
        void qc.invalidateQueries({ queryKey: agileKeys.releases });
      }),
    [qc],
  );
}

// ───────────── Sprints ─────────────

export function useSprints(params: SprintListParams, enabled = true) {
  return useQuery({
    queryKey: agileKeys.sprintList(params),
    queryFn: ({ signal }) => api.get<Paginated<SprintDto>>('/sprints', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSprint(id: string | undefined) {
  return useQuery({
    queryKey: agileKeys.sprint(id ?? ''),
    queryFn: ({ signal }) => api.get<SprintDetailDto>(`/sprints/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useSprintBurndown(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: agileKeys.burndown(id ?? ''),
    queryFn: ({ signal }) => api.get<SprintBurndownDto>(`/sprints/${id}/burndown`, { signal }),
    enabled: !!id && enabled,
  });
}

export function useSprintBacklog(params: BacklogParams, enabled = true) {
  return useQuery({
    queryKey: agileKeys.backlog(params),
    queryFn: ({ signal }) => api.get<AgileTaskListDto>('/sprints/backlog', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled: !!params.projectId && enabled,
  });
}

export function useVelocity(projectId: string | undefined, limit = 6) {
  return useQuery({
    queryKey: agileKeys.velocity(projectId ?? '', limit),
    queryFn: ({ signal }) =>
      api.get<VelocityDto>(`/projects/${projectId}/velocity`, { query: { limit }, signal }),
    enabled: !!projectId,
  });
}

/**
 * Agile mutations invalidate sprint/release/task views. By default they resolve after the agile views
 * have refetched; deletes don't wait (the caller usually navigates away from the deleted entity).
 */
function useAgileMutation<TVars, TData>(
  fn: (vars: TVars) => Promise<TData>,
  {
    onSuccess,
    awaitRefresh = true,
  }: { onSuccess?: (data: TData, vars: TVars, qc: QueryClient) => void; awaitRefresh?: boolean } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: AGILE_MUTATION,
    mutationFn: fn,
    onSuccess: async (data, vars) => {
      onSuccess?.(data, vars, qc);
      const refresh = invalidateAgile(qc);
      if (awaitRefresh) await refresh;
    },
  });
}

export function useCreateSprint() {
  return useAgileMutation((body: CreateSprintFormValues) => api.post<SprintDetailDto>('/sprints', body));
}

export function useUpdateSprint(id: string) {
  return useAgileMutation(
    (body: UpdateSprintFormValues) => api.patch<SprintDetailDto>(`/sprints/${id}`, body),
    {
      onSuccess: (data, _vars, qc) => qc.setQueryData(agileKeys.sprint(id), data),
    },
  );
}

export function useDeleteSprint() {
  return useAgileMutation((id: string) => api.delete<void>(`/sprints/${id}`), { awaitRefresh: false });
}

export function useAddSprintTasks() {
  return useAgileMutation(({ sprintId, taskIds }: { sprintId: string; taskIds: string[] }) =>
    api.post<SprintDetailDto>(`/sprints/${sprintId}/tasks`, { taskIds }),
  );
}

export function useRemoveSprintTask() {
  return useAgileMutation(({ sprintId, taskId }: { sprintId: string; taskId: string }) =>
    api.delete<void>(`/sprints/${sprintId}/tasks/${taskId}`),
  );
}

export function useStartSprint(id: string) {
  return useAgileMutation(
    (body: StartSprintFormValues) => api.post<SprintDetailDto>(`/sprints/${id}/start`, body),
    {
      onSuccess: (data, _vars, qc) => qc.setQueryData(agileKeys.sprint(id), data),
    },
  );
}

export function useCompleteSprint(id: string) {
  return useAgileMutation((body: CompleteSprintInput) =>
    api.post<SprintCompletionDto>(`/sprints/${id}/complete`, body),
  );
}

// ───────────── Releases ─────────────

export function useReleases(params: ReleaseListParams, enabled = true) {
  return useQuery({
    queryKey: agileKeys.releaseList(params),
    queryFn: ({ signal }) => api.get<Paginated<ReleaseDto>>('/releases', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useRelease(id: string | undefined) {
  return useQuery({
    queryKey: agileKeys.release(id ?? ''),
    queryFn: ({ signal }) => api.get<ReleaseDetailDto>(`/releases/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useReleaseCandidates(id: string, q: string, enabled = true) {
  return useQuery({
    queryKey: agileKeys.candidates(id, q),
    queryFn: ({ signal }) =>
      api.get<AgileTaskListDto>(`/releases/${id}/candidates`, {
        query: { q: q || undefined, limit: 100 },
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCreateRelease() {
  return useAgileMutation((body: CreateReleaseFormValues) => api.post<ReleaseDetailDto>('/releases', body));
}

export function useUpdateRelease(id: string) {
  return useAgileMutation(
    (body: UpdateReleaseFormValues) => api.patch<ReleaseDetailDto>(`/releases/${id}`, body),
    {
      onSuccess: (data, _vars, qc) => qc.setQueryData(agileKeys.release(id), data),
    },
  );
}

export function useDeleteRelease() {
  return useAgileMutation((id: string) => api.delete<void>(`/releases/${id}`), { awaitRefresh: false });
}

export function useAddReleaseTasks(id: string) {
  return useAgileMutation(
    (taskIds: string[]) => api.post<ReleaseDetailDto>(`/releases/${id}/tasks`, { taskIds }),
    {
      onSuccess: (data, _vars, qc) => qc.setQueryData(agileKeys.release(id), data),
    },
  );
}

export function useRemoveReleaseTask(id: string) {
  return useAgileMutation((taskId: string) => api.delete<void>(`/releases/${id}/tasks/${taskId}`));
}

export function useReleaseAction(id: string) {
  return useAgileMutation(
    (body: ReleaseActionFormValues) => api.post<ReleaseDetailDto>(`/releases/${id}/release`, body),
    {
      onSuccess: (data, _vars, qc) => qc.setQueryData(agileKeys.release(id), data),
    },
  );
}
