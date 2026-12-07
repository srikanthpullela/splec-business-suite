import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CiRunDto,
  ConnectIntegrationResultDto,
  GithubConnectInput,
  GithubRepoDto,
  GithubStatusDto,
  InboundWebhookEventDto,
  LinkRepositoryInput,
  LinkRepositoryResultDto,
  ProjectRepositoriesDto,
  RepositoryLinkDto,
  TaskDevLinksDto,
} from '@splec/shared';
import { api } from '@/lib/api';

// Keys live under ['integrations', …] so the marketplace's connect/disconnect invalidation refreshes them too.
export const githubKeys = {
  all: ['integrations', 'github'] as const,
  status: () => ['integrations', 'github', 'status'] as const,
  repos: () => ['integrations', 'github', 'repos'] as const,
  links: () => ['integrations', 'github', 'links'] as const,
  events: (limit: number) => ['integrations', 'github', 'events', limit] as const,
  projectRepos: (projectId: string) => ['integrations', 'github', 'project', projectId, 'repositories'] as const,
  ciRuns: (projectId: string, limit: number) => ['integrations', 'github', 'project', projectId, 'ci-runs', limit] as const,
};

export const devLinkKeys = {
  all: ['integrations', 'dev-links'] as const,
  task: (taskId: string) => ['integrations', 'dev-links', taskId] as const,
};

export function useGithubStatus() {
  return useQuery({ queryKey: githubKeys.status(), queryFn: ({ signal }) => api.get<GithubStatusDto>('/integrations/github/status', { signal }) });
}

export function useGithubRepos(enabled = true) {
  return useQuery({
    queryKey: githubKeys.repos(),
    queryFn: ({ signal }) => api.get<GithubRepoDto[]>('/integrations/github/repos', { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function useGithubLinks(enabled = true) {
  return useQuery({ queryKey: githubKeys.links(), queryFn: ({ signal }) => api.get<RepositoryLinkDto[]>('/integrations/github/links', { signal }), enabled });
}

export function useGithubEvents(limit = 25, enabled = true) {
  return useQuery({
    queryKey: githubKeys.events(limit),
    queryFn: ({ signal }) => api.get<InboundWebhookEventDto[]>('/integrations/github/events', { query: { limit }, signal }),
    enabled,
    refetchInterval: 30_000,
  });
}

export function useProjectRepositories(projectId: string) {
  return useQuery({
    queryKey: githubKeys.projectRepos(projectId),
    queryFn: ({ signal }) => api.get<ProjectRepositoriesDto>(`/projects/${projectId}/repositories`, { signal }),
    enabled: !!projectId,
    retry: false,
  });
}

export function useProjectCiRuns(projectId: string, limit = 10, enabled = true) {
  return useQuery({
    queryKey: githubKeys.ciRuns(projectId, limit),
    queryFn: ({ signal }) => api.get<CiRunDto[]>(`/projects/${projectId}/ci-runs`, { query: { limit }, signal }),
    enabled: enabled && !!projectId,
    refetchInterval: 60_000,
  });
}

export function useTaskDevLinks(taskId: string) {
  return useQuery({
    queryKey: devLinkKeys.task(taskId),
    queryFn: ({ signal }) => api.get<TaskDevLinksDto>(`/tasks/${taskId}/external-links`, { signal }),
    enabled: !!taskId,
    retry: false,
  });
}

function useInvalidateIntegrations() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['integrations'] });
}

export function useConnectGithub() {
  const invalidate = useInvalidateIntegrations();
  return useMutation({
    mutationFn: (body: GithubConnectInput) => api.post<ConnectIntegrationResultDto>('/integrations/github/connect', body),
    onSuccess: invalidate,
  });
}

/** Disconnects any connection by id (GitHub or Jira) and refreshes integration data. */
export function useDisconnectConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) => api.delete(`/integrations/connections/${connectionId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['integrations'] }),
  });
}

export function useLinkRepository() {
  const invalidate = useInvalidateIntegrations();
  return useMutation({
    mutationFn: ({ projectId, ...body }: LinkRepositoryInput & { projectId: string }) =>
      api.post<LinkRepositoryResultDto>(`/projects/${projectId}/repositories`, body),
    onSuccess: invalidate,
  });
}

export function useUnlinkRepository() {
  const invalidate = useInvalidateIntegrations();
  return useMutation({
    mutationFn: ({ projectId, linkId }: { projectId: string; linkId: string }) => api.delete(`/projects/${projectId}/repositories/${linkId}`),
    onSuccess: invalidate,
  });
}
