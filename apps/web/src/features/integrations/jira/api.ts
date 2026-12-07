import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConnectIntegrationResultDto,
  JiraConnectInput,
  JiraImportedProjectDto,
  JiraImportFormValues,
  JiraImportResultDto,
  JiraProjectDto,
  JiraStatusDto,
  JiraSyncResultDto,
} from '@splec/shared';
import { api } from '@/lib/api';

export const jiraKeys = {
  all: ['integrations', 'jira'] as const,
  status: () => ['integrations', 'jira', 'status'] as const,
  projects: () => ['integrations', 'jira', 'projects'] as const,
  imports: () => ['integrations', 'jira', 'imports'] as const,
};

export function useJiraStatus() {
  return useQuery({ queryKey: jiraKeys.status(), queryFn: ({ signal }) => api.get<JiraStatusDto>('/integrations/jira/status', { signal }) });
}

export function useJiraProjects(enabled = true) {
  return useQuery({
    queryKey: jiraKeys.projects(),
    queryFn: ({ signal }) => api.get<JiraProjectDto[]>('/integrations/jira/projects', { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function useJiraImports(enabled = true) {
  return useQuery({ queryKey: jiraKeys.imports(), queryFn: ({ signal }) => api.get<JiraImportedProjectDto[]>('/integrations/jira/imports', { signal }), enabled });
}

/** Imports and syncs create/update projects and tasks, so those caches are refreshed as well. */
function useInvalidateAfterImport() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['integrations'] }),
      qc.invalidateQueries({ queryKey: ['projects'] }),
      qc.invalidateQueries({ queryKey: ['tasks'] }),
    ]);
}

export function useConnectJira() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: JiraConnectInput) => api.post<ConnectIntegrationResultDto>('/integrations/jira/connect', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['integrations'] }),
  });
}

export function useJiraImport() {
  const invalidate = useInvalidateAfterImport();
  return useMutation({
    mutationFn: (body: JiraImportFormValues) => api.post<JiraImportResultDto>('/integrations/jira/import', body),
    // Failures are recorded on the connection (last error), so refresh either way.
    onSettled: invalidate,
  });
}

export function useJiraSync() {
  const invalidate = useInvalidateAfterImport();
  return useMutation({
    mutationFn: () => api.post<JiraSyncResultDto>('/integrations/jira/sync'),
    onSettled: invalidate,
  });
}
