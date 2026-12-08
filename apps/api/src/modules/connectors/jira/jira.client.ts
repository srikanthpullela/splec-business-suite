import { Injectable } from '@nestjs/common';
import { ProviderHttpError, providerFetch } from '../http';
import type { JiraIssue } from './jira-mapping';

export type JiraCredentials = { email: string; apiToken: string };

export interface JiraMyself {
  accountId: string;
  displayName?: string | null;
  emailAddress?: string | null;
  timeZone?: string | null;
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
  projectTypeKey?: string | null;
}

export interface JiraIssuePage {
  issues: JiraIssue[];
  /** True when Jira reported no further pages. */
  last: boolean;
}

export const JIRA_ISSUE_FIELDS = ['summary', 'description', 'issuetype', 'status', 'priority', 'assignee', 'duedate', 'created', 'updated', 'resolutiondate', 'labels', 'parent'];
const PAGE_SIZE = 100;
const MAX_PROJECTS = 500;

/** Minimal Jira Cloud REST v3 client (Basic auth with email + API token). `site` is a validated https://*.atlassian.net origin. */
@Injectable()
export class JiraClient {
  private request<T>(site: string, creds: JiraCredentials, path: string) {
    return providerFetch<T>({
      provider: 'Jira',
      url: `${site}${path}`,
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        Authorization: `Basic ${Buffer.from(`${creds.email}:${creds.apiToken}`, 'utf8').toString('base64')}`,
        'User-Agent': 'Elqyra-Business-Suite',
      },
    });
  }

  async myself(site: string, creds: JiraCredentials): Promise<JiraMyself> {
    return (await this.request<JiraMyself>(site, creds, '/rest/api/3/myself')).data;
  }

  async listProjects(site: string, creds: JiraCredentials): Promise<JiraProject[]> {
    const out: JiraProject[] = [];
    for (let startAt = 0; out.length < MAX_PROJECTS; ) {
      const res = await this.request<{ values?: JiraProject[]; isLast?: boolean; total?: number }>(site, creds, `/rest/api/3/project/search?startAt=${startAt}&maxResults=50&orderBy=key`);
      const batch = Array.isArray(res.data?.values) ? res.data.values : [];
      out.push(...batch);
      startAt += batch.length;
      if (!batch.length || res.data.isLast !== false) break;
    }
    return out.slice(0, MAX_PROJECTS);
  }

  async getProject(site: string, creds: JiraCredentials, keyOrId: string): Promise<JiraProject> {
    return (await this.request<JiraProject>(site, creds, `/rest/api/3/project/${encodeURIComponent(keyOrId)}`)).data;
  }

  /**
   * Pages through issues matching `jql` with the enhanced search API (`/search/jql`, `nextPageToken`),
   * falling back to the legacy `/search` (`startAt`) when the site doesn't offer it. Stops at `maxIssues`.
   */
  async *searchIssues(site: string, creds: JiraCredentials, jql: string, maxIssues: number): AsyncGenerator<JiraIssuePage> {
    const fields = JIRA_ISSUE_FIELDS.join(',');
    let legacy = false;
    let nextPageToken: string | undefined;
    let startAt = 0;
    let fetched = 0;
    while (fetched < maxIssues) {
      const maxResults = Math.min(PAGE_SIZE, maxIssues - fetched);
      let issues: JiraIssue[];
      let last: boolean;
      if (!legacy) {
        const qs = new URLSearchParams({ jql, fields, maxResults: String(maxResults) });
        if (nextPageToken) qs.set('nextPageToken', nextPageToken);
        try {
          const { data } = await this.request<{ issues?: JiraIssue[]; nextPageToken?: string | null; isLast?: boolean }>(site, creds, `/rest/api/3/search/jql?${qs}`);
          issues = Array.isArray(data?.issues) ? data.issues : [];
          nextPageToken = data?.nextPageToken ?? undefined;
          last = !nextPageToken || data?.isLast === true || issues.length === 0;
        } catch (err) {
          if (fetched === 0 && !nextPageToken && err instanceof ProviderHttpError && [404, 405, 410].includes(err.status)) {
            legacy = true;
            continue;
          }
          throw err;
        }
      } else {
        const qs = new URLSearchParams({ jql, fields, startAt: String(startAt), maxResults: String(maxResults) });
        const { data } = await this.request<{ issues?: JiraIssue[]; total?: number }>(site, creds, `/rest/api/3/search?${qs}`);
        issues = Array.isArray(data?.issues) ? data.issues : [];
        startAt += issues.length;
        last = issues.length === 0 || (typeof data?.total === 'number' && startAt >= data.total);
      }
      fetched += issues.length;
      yield { issues, last };
      if (last) return;
    }
  }
}
