import { Injectable } from '@nestjs/common';
import { GITHUB_WEBHOOK_EVENTS } from '@splec/shared';
import { providerFetch } from '../http';

export const GITHUB_API = 'https://api.github.com';
const MAX_REPOS = 300;

export interface GithubUser {
  id: number;
  login: string;
  avatar_url?: string | null;
  name?: string | null;
}

export interface GithubRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch?: string | null;
  html_url: string;
  archived?: boolean;
}

export interface GithubHook {
  id: number;
  config?: { url?: string | null } | null;
}

function repoPath(fullName: string) {
  const [owner, repo] = fullName.split('/');
  return `${encodeURIComponent(owner ?? '')}/${encodeURIComponent(repo ?? '')}`;
}

/** Minimal GitHub REST client (fine-grained personal access token). */
@Injectable()
export class GithubClient {
  private request<T>(token: string, path: string, init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; timeoutMs?: number } = {}) {
    return providerFetch<T>({
      provider: 'GitHub',
      url: `${GITHUB_API}${path}`,
      method: init.method,
      body: init.body,
      timeoutMs: init.timeoutMs,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'Elqyra-Business-Suite',
      },
    });
  }

  async getUser(token: string): Promise<{ user: GithubUser; scopes: string[] }> {
    const res = await this.request<GithubUser>(token, '/user');
    const scopes = (res.headers.get('x-oauth-scopes') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return { user: res.data, scopes };
  }

  /** Repositories the token can access (up to 300, sorted by name). */
  async listRepos(token: string): Promise<GithubRepo[]> {
    const out: GithubRepo[] = [];
    for (let page = 1; out.length < MAX_REPOS; page++) {
      const res = await this.request<GithubRepo[]>(token, `/user/repos?per_page=100&page=${page}&sort=full_name`);
      const batch = Array.isArray(res.data) ? res.data : [];
      out.push(...batch);
      if (batch.length < 100 || !/rel="next"/.test(res.headers.get('link') ?? 'rel="next"')) break;
    }
    return out.slice(0, MAX_REPOS);
  }

  async getRepo(token: string, fullName: string): Promise<GithubRepo> {
    return (await this.request<GithubRepo>(token, `/repos/${repoPath(fullName)}`)).data;
  }

  async createHook(token: string, fullName: string, config: { url: string; secret: string }): Promise<GithubHook> {
    const res = await this.request<GithubHook>(token, `/repos/${repoPath(fullName)}/hooks`, {
      method: 'POST',
      body: { name: 'web', active: true, events: [...GITHUB_WEBHOOK_EVENTS], config: { url: config.url, content_type: 'json', secret: config.secret, insecure_ssl: '0' } },
    });
    return res.data;
  }

  /** Best-effort removal of the webhook pointing at `url`. Returns true when a hook was deleted. */
  async deleteHookByUrl(token: string, fullName: string, url: string): Promise<boolean> {
    const hooks = (await this.request<GithubHook[]>(token, `/repos/${repoPath(fullName)}/hooks?per_page=100`, { timeoutMs: 8_000 })).data;
    const match = (Array.isArray(hooks) ? hooks : []).filter((h) => h.config?.url === url);
    for (const h of match) await this.request(token, `/repos/${repoPath(fullName)}/hooks/${h.id}`, { method: 'DELETE', timeoutMs: 8_000 });
    return match.length > 0;
  }
}
