import { z } from 'zod';
import type { IntegrationStatus } from '../enums';
import { emailSchema } from './auth';

// Zod schemas & DTOs for the development connectors (GitHub, Atlassian Jira Cloud).
// Shared by API validation and web forms.

export const GITHUB_PROVIDER_KEY = 'github';
export const JIRA_PROVIDER_KEY = 'jira';

/** Where users create the credentials Elqyra asks for. */
export const GITHUB_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
export const JIRA_API_TOKEN_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens';

/** Events Elqyra subscribes to on each linked repository webhook. */
export const GITHUB_WEBHOOK_EVENTS = ['push', 'pull_request', 'workflow_run'] as const;

/** Repository permissions a fine-grained GitHub token needs (shown in the setup instructions). */
export const GITHUB_TOKEN_PERMISSIONS = [
  { name: 'Contents', access: 'Read-only', why: 'commits pushed to linked repositories' },
  { name: 'Pull requests', access: 'Read-only', why: 'pull request status on tasks' },
  { name: 'Webhooks', access: 'Read and write', why: 'creating the signed webhook on each linked repository' },
  { name: 'Actions', access: 'Read-only', why: 'CI / workflow run results on projects' },
] as const;

export const GITHUB_REPO_FULL_NAME_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

// ─────────────────────────── GitHub ───────────────────────────

export const githubConnectSchema = z.strictObject({
  token: z
    .string()
    .trim()
    .min(20, 'Paste the full personal access token')
    .max(255, "That doesn't look like a GitHub token")
    .regex(/^[A-Za-z0-9_]+$/, "That doesn't look like a GitHub token"),
});
export type GithubConnectInput = z.input<typeof githubConnectSchema>;

export const linkRepositorySchema = z.object({
  repoFullName: z.string().trim().regex(GITHUB_REPO_FULL_NAME_REGEX, 'Choose a repository (owner/name)'),
});
export type LinkRepositoryInput = z.infer<typeof linkRepositorySchema>;

export const ciRunsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) });
export type CiRunsQuery = z.infer<typeof ciRunsQuerySchema>;

export const inboundEventsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25) });
export type InboundEventsQuery = z.infer<typeof inboundEventsQuerySchema>;

export interface ProjectRefDto {
  id: string;
  code: string;
  name: string;
}

export interface GithubAccountDto {
  /** Integration connection id (use with `DELETE /integrations/connections/:id`). */
  id: string;
  status: IntegrationStatus;
  login: string;
  avatarUrl: string | null;
  lastError: string | null;
  connectedAt: string;
  connectedBy: string | null;
}

export interface GithubStatusDto {
  connection: GithubAccountDto | null;
  repositoryCount: number;
  /** Base of the per-repository webhook URLs (`<base>/<repositoryLinkId>`). */
  webhookBaseUrl: string;
}

/** A repository the connected token can access. */
export interface GithubRepoDto {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  defaultBranch: string | null;
  url: string;
  linkedProject: ProjectRefDto | null;
}

export type InboundWebhookStatusValue = 'RECEIVED' | 'PROCESSED' | 'IGNORED' | 'FAILED';

export interface RepositoryLinkDto {
  id: string;
  repoFullName: string;
  url: string;
  project: ProjectRefDto;
  webhookUrl: string;
  /** False once the GitHub connection was disconnected (signing secret wiped). */
  webhookSecretSet: boolean;
  lastDelivery: { at: string; eventType: string | null; status: InboundWebhookStatusValue; signatureValid: boolean } | null;
  createdAt: string;
}

export interface LinkRepositoryResultDto {
  repository: RepositoryLinkDto;
  /** True when Elqyra created the webhook on GitHub; otherwise add it manually with `webhookUrl` + `secret`. */
  webhookCreated: boolean;
  webhookUrl: string;
  /** Signing secret — returned only when the webhook must be added manually, and never again. */
  secret: string | null;
  message: string;
}

export interface ProjectRepositoriesDto {
  githubConnected: boolean;
  repositories: RepositoryLinkDto[];
}

export interface InboundWebhookEventDto {
  id: string;
  eventType: string | null;
  deliveryId: string | null;
  status: InboundWebhookStatusValue;
  signatureValid: boolean;
  repoFullName: string | null;
  summary: string | null;
  error: string | null;
  receivedAt: string;
  processedAt: string | null;
}

// ─────────────────────────── Linked development activity ───────────────────────────

export interface ExternalLinkBaseDto {
  id: string;
  provider: string;
  externalId: string;
  url: string | null;
  title: string | null;
  state: string | null;
  occurredAt: string | null;
  updatedAt: string;
}

export interface CommitLinkDto extends ExternalLinkBaseDto {
  sha: string;
  shortSha: string;
  message: string;
  author: string | null;
  branch: string | null;
  repo: string | null;
}

export type PullRequestState = 'open' | 'closed' | 'merged';

export interface PullRequestLinkDto extends ExternalLinkBaseDto {
  number: number | null;
  repo: string | null;
  prState: PullRequestState;
  draft: boolean;
  branch: string | null;
  author: string | null;
}

export interface JiraIssueLinkDto extends ExternalLinkBaseDto {
  key: string;
  status: string | null;
  statusCategory: string | null;
  issueType: string | null;
}

/** A GitHub Actions workflow run on a linked repository (build/deployment status; Elqyra never triggers runs). */
export interface CiRunDto extends ExternalLinkBaseDto {
  workflow: string | null;
  runNumber: number | null;
  /** queued | in_progress | completed */
  status: string | null;
  /** success | failure | cancelled | skipped | timed_out | action_required | neutral | stale | null */
  conclusion: string | null;
  branch: string | null;
  sha: string | null;
  event: string | null;
  actor: string | null;
  repo: string | null;
}

export interface TaskDevLinksDto {
  taskId: string;
  commits: CommitLinkDto[];
  pullRequests: PullRequestLinkDto[];
  jiraIssues: JiraIssueLinkDto[];
  /** Whether the company has GitHub / Jira connected (lets the UI stay quiet when neither is used). */
  connected: { github: boolean; jira: boolean };
}

// ─────────────────────────── Jira Cloud ───────────────────────────

const JIRA_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/;

/**
 * Normalises a Jira Cloud site address to `https://<name>.atlassian.net` (any path is dropped).
 * Returns null for anything that is not an https atlassian.net site (SSRF guard).
 */
export function normalizeJiraSiteUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 200) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  return JIRA_HOST_REGEX.test(host) ? `https://${host}` : null;
}

export const jiraConnectSchema = z.strictObject({
  siteUrl: z
    .string()
    .trim()
    .min(1, 'Site URL is required')
    .refine((v) => normalizeJiraSiteUrl(v) !== null, 'Use your Jira Cloud address, e.g. https://your-company.atlassian.net')
    .transform((v) => normalizeJiraSiteUrl(v)!),
  email: emailSchema,
  apiToken: z.string().trim().min(16, 'Paste the full API token').max(2000, "That doesn't look like an Atlassian API token"),
});
export type JiraConnectInput = z.input<typeof jiraConnectSchema>;

export const JIRA_PROJECT_KEY_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;

export const jiraImportSchema = z.object({
  jiraProjectKey: z.string().trim().toUpperCase().regex(JIRA_PROJECT_KEY_REGEX, 'Choose a Jira project'),
  /** Existing Elqyra project to import into; omit to create a new project. */
  targetProjectId: z.uuid().nullable().optional(),
});
export type JiraImportInput = z.infer<typeof jiraImportSchema>;
export type JiraImportFormValues = z.input<typeof jiraImportSchema>;

export interface JiraAccountDto {
  id: string;
  status: IntegrationStatus;
  siteUrl: string;
  accountName: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  connectedAt: string;
  connectedBy: string | null;
}

export interface JiraStatusDto {
  connection: JiraAccountDto | null;
  importedProjectCount: number;
}

export interface JiraProjectDto {
  id: string;
  key: string;
  name: string;
  projectType: string | null;
  importedInto: ProjectRefDto | null;
}

export interface JiraImportedProjectDto {
  jiraProjectId: string;
  jiraProjectKey: string;
  jiraProjectName: string;
  url: string | null;
  project: ProjectRefDto;
  issueCount: number;
  lastSyncedAt: string | null;
  /** True while a capped import still has older issues to bring in (Sync continues it). */
  incomplete: boolean;
}

export interface JiraImportResultDto {
  projectId: string;
  projectCode: string;
  projectName: string;
  jiraProjectKey: string;
  /** True when this import created the Elqyra project. */
  createdProject: boolean;
  created: number;
  updated: number;
  skipped: number;
  /** True when the per-run issue cap was reached; Sync (or importing again) continues where it stopped. */
  truncated: boolean;
}

export interface JiraSyncProjectResultDto {
  jiraProjectKey: string;
  projectId: string;
  projectCode: string;
  created: number;
  updated: number;
  skipped: number;
  error: string | null;
}

export interface JiraSyncResultDto {
  created: number;
  updated: number;
  skipped: number;
  syncedAt: string;
  projects: JiraSyncProjectResultDto[];
}
