import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateIdeaCommentInput,
  CreateIdeaInput,
  IdeaCommentDto,
  IdeaDto,
  IdeaGroupDto,
  IdeaGroupInput,
  IdeaGroupsDto,
  IdeaSummaryDto,
  Paginated,
  UpdateIdeaInput,
} from '@splec/shared';
import { api } from '@/lib/api';

export interface IdeaListParams {
  page: number;
  pageSize: number;
  q?: string;
  sort?: string;
  groupId?: string;
}

export const ideaKeys = {
  all: ['ideas'] as const,
  groups: () => [...ideaKeys.all, 'groups'] as const,
  lists: () => [...ideaKeys.all, 'list'] as const,
  list: (p: IdeaListParams) => [...ideaKeys.lists(), p] as const,
  detail: (id: string) => [...ideaKeys.all, 'detail', id] as const,
  comments: (id: string) => [...ideaKeys.all, 'comments', id] as const,
};

/** Other directors' comments and edits show up without reloading. */
const COMMENTS_POLL_MS = 15_000;
const IDEA_POLL_MS = 30_000;

export function useIdeaGroups() {
  return useQuery({ queryKey: ideaKeys.groups(), queryFn: ({ signal }) => api.get<IdeaGroupsDto>('/idea-groups', { signal }) });
}

export function useSaveIdeaGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: IdeaGroupInput }) =>
      id ? api.patch<IdeaGroupDto>(`/idea-groups/${id}`, body) : api.post<IdeaGroupDto>('/idea-groups', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ideaKeys.all }),
  });
}

export function useDeleteIdeaGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/idea-groups/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ideaKeys.all }),
  });
}

export function useIdeas(params: IdeaListParams) {
  return useQuery({
    queryKey: ideaKeys.list(params),
    queryFn: ({ signal }) => api.get<Paginated<IdeaSummaryDto>>('/ideas', { signal, query: { ...params } }),
    placeholderData: keepPreviousData,
  });
}

export function useIdea(id: string | undefined, opts: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: ideaKeys.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<IdeaDto>(`/ideas/${id}`, { signal }),
    enabled: !!id,
    refetchInterval: opts.poll ? IDEA_POLL_MS : false,
  });
}

export function useCreateIdea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateIdeaInput) => api.post<IdeaDto>('/ideas', body),
    onSuccess: (idea) => {
      qc.setQueryData(ideaKeys.detail(idea.id), idea);
      void qc.invalidateQueries({ queryKey: ideaKeys.lists() });
      void qc.invalidateQueries({ queryKey: ideaKeys.groups() });
    },
  });
}

export function useUpdateIdea(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateIdeaInput) => api.patch<IdeaDto>(`/ideas/${id}`, body),
    onSuccess: (idea) => {
      qc.setQueryData(ideaKeys.detail(id), idea);
      void qc.invalidateQueries({ queryKey: ideaKeys.lists() });
      void qc.invalidateQueries({ queryKey: ideaKeys.groups() });
    },
  });
}

export function useDeleteIdea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/ideas/${id}`),
    onSuccess: (_r, id) => {
      qc.removeQueries({ queryKey: ideaKeys.detail(id) });
      qc.removeQueries({ queryKey: ideaKeys.comments(id) });
      void qc.invalidateQueries({ queryKey: ideaKeys.lists() });
      void qc.invalidateQueries({ queryKey: ideaKeys.groups() });
    },
  });
}

export function useIdeaComments(ideaId: string | undefined) {
  return useQuery({
    queryKey: ideaKeys.comments(ideaId ?? ''),
    queryFn: ({ signal }) => api.get<IdeaCommentDto[]>(`/ideas/${ideaId}/comments`, { signal }),
    enabled: !!ideaId,
    refetchInterval: COMMENTS_POLL_MS,
  });
}

/** Refreshes the discussion plus the counts shown on the idea and in lists. */
function useAfterCommentChange(ideaId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ideaKeys.comments(ideaId) });
    void qc.invalidateQueries({ queryKey: ideaKeys.detail(ideaId) });
    void qc.invalidateQueries({ queryKey: ideaKeys.lists() });
  };
}

export function useAddIdeaComment(ideaId: string) {
  const done = useAfterCommentChange(ideaId);
  return useMutation({ mutationFn: (body: CreateIdeaCommentInput) => api.post<IdeaCommentDto>(`/ideas/${ideaId}/comments`, body), onSuccess: done });
}

export function useUpdateIdeaComment(ideaId: string) {
  const done = useAfterCommentChange(ideaId);
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: string }) => api.patch<IdeaCommentDto>(`/idea-comments/${id}`, { body }), onSuccess: done });
}

export function useDeleteIdeaComment(ideaId: string) {
  const done = useAfterCommentChange(ideaId);
  return useMutation({ mutationFn: (id: string) => api.delete(`/idea-comments/${id}`), onSuccess: done });
}

export function useResolveIdeaThread(ideaId: string) {
  const done = useAfterCommentChange(ideaId);
  return useMutation({
    mutationFn: ({ id, resolved }: { id: string; resolved: boolean }) => api.post<IdeaCommentDto>(`/idea-comments/${id}/${resolved ? 'resolve' : 'reopen'}`),
    onSuccess: done,
  });
}
