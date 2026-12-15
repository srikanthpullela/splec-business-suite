import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  AttachmentDto,
  BoardDto,
  CreateTaskFormValues,
  MoveTaskInput,
  Paginated,
  TaskActivityDto,
  TaskCommentDto,
  TaskDetailDto,
  TaskDto,
  UpdateTaskInput,
} from '@splec/shared';
import { api } from '@/lib/api';

/** Filters shared by the task list and board endpoints (comma lists for multi-value enums). */
export interface TaskFilters {
  projectId?: string;
  status?: string;
  type?: string;
  priority?: string;
  severity?: string;
  assigneeId?: string;
  reporterId?: string;
  q?: string;
  overdue?: boolean;
  parentId?: string;
  milestoneId?: string;
  dueBefore?: string;
}

export interface TaskListParams extends TaskFilters {
  page: number;
  pageSize: number;
  sort?: string;
}

export const taskKeys = {
  all: ['tasks'] as const,
  list: (p: TaskListParams) => ['tasks', 'list', p] as const,
  board: (f: TaskFilters) => ['tasks', 'board', f] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
  comments: (id: string) => ['tasks', 'comments', id] as const,
  activity: (id: string) => ['tasks', 'activity', id] as const,
};

/** Task changes affect lists, boards, project progress/health and milestone counts. */
function invalidateAll(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: taskKeys.all });
  void qc.invalidateQueries({ queryKey: ['projects'] });
  void qc.invalidateQueries({ queryKey: ['milestones'] });
}

export function useTasks(params: TaskListParams, enabled = true) {
  return useQuery({
    queryKey: taskKeys.list(params),
    queryFn: ({ signal }) => api.get<Paginated<TaskDto>>('/tasks', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useTaskBoard(filters: TaskFilters, enabled = true) {
  return useQuery({
    queryKey: taskKeys.board(filters),
    queryFn: ({ signal }) => api.get<BoardDto>('/tasks/board', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useTask(id: string | null | undefined) {
  return useQuery({
    queryKey: taskKeys.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<TaskDetailDto>(`/tasks/${id}`, { signal }),
    enabled: !!id,
  });
}

/** Keeps the open ticket's files in step after an upload or removal, and refreshes its history. */
export function useTaskAttachments(taskId: string) {
  const qc = useQueryClient();
  const set = (update: (list: AttachmentDto[]) => AttachmentDto[]) =>
    qc.setQueryData<TaskDetailDto>(taskKeys.detail(taskId), (t) => (t ? { ...t, attachments: update(t.attachments) } : t));
  const refreshHistory = () => void qc.invalidateQueries({ queryKey: taskKeys.activity(taskId) });
  return {
    added: (a: AttachmentDto) => {
      set((list) => [...list.filter((x) => x.id !== a.id), a]);
      refreshHistory();
    },
    removed: (id: string) => {
      set((list) => list.filter((x) => x.id !== id));
      refreshHistory();
    },
  };
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTaskFormValues) => api.post<TaskDetailDto>('/tasks', body),
    onSuccess: () => invalidateAll(qc),
  });
}

export function useUpdateTask(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateTaskInput) => api.patch<TaskDetailDto>(`/tasks/${id}`, body),
    onSuccess: (data) => {
      qc.setQueryData(taskKeys.detail(id), data);
      invalidateAll(qc);
    },
  });
}

/** Update any task by id (for inline quick actions in lists). */
export function useQuickUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateTaskInput & { id: string }) => api.patch<TaskDetailDto>(`/tasks/${id}`, body),
    onSuccess: () => invalidateAll(qc),
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/tasks/${id}`),
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: taskKeys.detail(id) });
      invalidateAll(qc);
    },
  });
}

export interface MoveTaskVars extends MoveTaskInput {
  id: string;
}

/** Kanban move. The board applies its own optimistic update; this only syncs afterwards. */
export function useMoveTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: MoveTaskVars) => api.post<TaskDto>(`/tasks/${id}/move`, body),
    onSettled: (_d, _e, vars) => {
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: taskKeys.activity(vars.id) });
    },
  });
}

// ───────────── Comments & activity ─────────────

export function useTaskComments(taskId: string | null | undefined) {
  return useQuery({
    queryKey: taskKeys.comments(taskId ?? ''),
    queryFn: ({ signal }) => api.get<TaskCommentDto[]>(`/tasks/${taskId}/comments`, { signal }),
    enabled: !!taskId,
  });
}

export function useTaskActivity(taskId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: taskKeys.activity(taskId ?? ''),
    queryFn: ({ signal }) => api.get<TaskActivityDto[]>(`/tasks/${taskId}/activity`, { signal }),
    enabled: !!taskId && enabled,
  });
}

function useInvalidateDiscussion(taskId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: taskKeys.comments(taskId) });
    void qc.invalidateQueries({ queryKey: taskKeys.activity(taskId) });
    void qc.invalidateQueries({ queryKey: taskKeys.detail(taskId) });
  };
}

export function useAddComment(taskId: string) {
  const done = useInvalidateDiscussion(taskId);
  return useMutation({ mutationFn: (body: string) => api.post<TaskCommentDto>(`/tasks/${taskId}/comments`, { body }), onSuccess: done });
}

export function useUpdateComment(taskId: string) {
  const done = useInvalidateDiscussion(taskId);
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: string }) => api.patch<TaskCommentDto>(`/comments/${id}`, { body }), onSuccess: done });
}

export function useDeleteComment(taskId: string) {
  const done = useInvalidateDiscussion(taskId);
  return useMutation({ mutationFn: (id: string) => api.delete<void>(`/comments/${id}`), onSuccess: done });
}

// ───────────── Dependencies ─────────────

export function useAddDependency(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dependsOnTaskId: string) => api.post<TaskDetailDto>(`/tasks/${taskId}/dependencies`, { dependsOnTaskId }),
    onSuccess: (data) => {
      qc.setQueryData(taskKeys.detail(taskId), data);
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

export function useRemoveDependency(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dependsOnTaskId: string) => api.delete<void>(`/tasks/${taskId}/dependencies/${dependsOnTaskId}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}
