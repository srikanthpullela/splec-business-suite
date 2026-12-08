import { BadRequestException, Injectable } from '@nestjs/common';
import { INTEGRATION_PROVIDER_BY_KEY, githubConnectSchema, type ConnectIntegrationInput, type ConnectIntegrationResultDto } from '@splec/shared';
import { requireAuth } from '../../../core/auth/auth.decorators';
import { loadEnv } from '../../../core/config/env';
import { currentAuth } from '../../../core/context/request-context';
import { Db } from '../../../core/db/db.service';
import type { Connector, ConnectorHealth } from '../../platform/integrations/connector';
import { ConnectionStore } from '../connection-store';
import { ProviderHttpError, errorText, toClientError } from '../http';
import { parseConnectInput } from '../validation';
import { GithubClient } from './github.client';

export type GithubCredentials = { token: string };

/** Public URL GitHub posts deliveries to for one repository link. */
export function githubWebhookUrl(repositoryLinkId = ''): string {
  return `${loadEnv().APP_URL.replace(/\/+$/, '')}/api/v1/webhooks/github/${repositoryLinkId}`;
}

/**
 * GitHub connector (Beta): one connection per company using a fine-grained personal access token,
 * validated against `GET /user` and stored encrypted. Repositories are linked per project.
 */
@Injectable()
export class GithubConnector implements Connector {
  readonly key = 'github';
  readonly provider = INTEGRATION_PROVIDER_BY_KEY.github;

  constructor(
    private readonly db: Db,
    private readonly store: ConnectionStore,
    private readonly client: GithubClient,
  ) {}

  async connect(tenantId: string, input: ConnectIntegrationInput): Promise<ConnectIntegrationResultDto> {
    const auth = requireAuth();
    if ('password' in input) throw new BadRequestException({ message: 'Passwords are never accepted. Use a fine-grained personal access token.', code: 'PASSWORD_NOT_ACCEPTED' });
    const { token } = parseConnectInput(githubConnectSchema, input);
    let user: Awaited<ReturnType<GithubClient['getUser']>>;
    try {
      user = await this.client.getUser(token);
    } catch (err) {
      throw toClientError(err, {
        unauthorized: 'GitHub rejected this token. Check that it was copied completely and has not expired or been revoked.',
        forbidden: 'GitHub refused this token. Make sure it has access to the repositories you want to link.',
      });
    }
    const login = user.user.login;
    return this.db.tenant(async (tx) => {
      await this.store.lock(tx, tenantId, this.key);
      const existing = await this.store.find(tx, tenantId, this.key);
      if (!existing) await this.store.assertWithinPlanLimit(tx, tenantId);
      const data = {
        status: 'CONNECTED' as const,
        displayName: `@${login}`,
        config: { login, avatarUrl: user.user.avatar_url ?? null },
        credentialsEnc: this.store.encrypt({ token }),
        externalAccountId: String(user.user.id),
        scopes: user.scopes,
        lastError: null,
      };
      const row = existing
        ? await tx.integrationConnection.update({ where: { id: existing.id }, data })
        : await tx.integrationConnection.create({ data: { ...data, tenantId, provider: this.key, connectedById: auth.userId } });
      return {
        provider: this.key,
        next: 'connected',
        url: '/integrations/github',
        connection: await this.store.toConnectionDto(tx, row),
        message: existing ? `Token updated — connected as @${login}.` : `Connected to GitHub as @${login}.`,
      };
    });
  }

  /** Removes the webhooks Elqyra created (best effort), then wipes the token and every webhook secret. */
  async disconnect(connectionId: string): Promise<void> {
    const tenantId = await this.tenantOf(connectionId);
    if (!tenantId) return;
    const loaded = await this.db.tenant(
      async (tx) => {
        const connection = await tx.integrationConnection.findFirst({ where: { id: connectionId, tenantId } });
        if (!connection) return null;
        const links = await tx.repositoryLink.findMany({ where: { tenantId, connectionId }, select: { id: true, repoFullName: true } });
        return { connection, links };
      },
      { tenantId },
    );
    if (!loaded) return;
    const token = this.store.decrypt<GithubCredentials>(loaded.connection)?.token;
    if (token) {
      // Best effort and time-boxed: a slow or unreachable GitHub must not block the disconnect.
      const deadline = Date.now() + 20_000;
      const targets = loaded.links.slice(0, 50);
      for (let i = 0; i < targets.length && Date.now() < deadline; i += 5) {
        await Promise.allSettled(targets.slice(i, i + 5).map((l) => this.client.deleteHookByUrl(token, l.repoFullName, githubWebhookUrl(l.id))));
      }
    }
    await this.db.tenant(
      async (tx) => {
        await tx.repositoryLink.updateMany({ where: { tenantId, connectionId }, data: { webhookSecretEnc: null } });
        await tx.integrationConnection.updateMany({ where: { id: connectionId, tenantId }, data: { credentialsEnc: null } });
      },
      { tenantId },
    );
  }

  async healthCheck(connectionId: string): Promise<ConnectorHealth> {
    const tenantId = await this.tenantOf(connectionId);
    if (!tenantId) return { ok: false, message: 'Connection not found' };
    const connection = await this.db.tenant((tx) => tx.integrationConnection.findFirst({ where: { id: connectionId, tenantId } }), { tenantId });
    const token = connection ? this.store.decrypt<GithubCredentials>(connection)?.token : null;
    if (!token) return { ok: false, message: 'No token stored — reconnect GitHub' };
    try {
      const { user } = await this.client.getUser(token);
      return { ok: true, message: `Authenticated as @${user.login}` };
    } catch (err) {
      return { ok: false, message: err instanceof ProviderHttpError && err.status === 401 ? 'GitHub rejected the token' : errorText(err) };
    }
  }

  private async tenantOf(connectionId: string): Promise<string | null> {
    const auth = currentAuth();
    if (auth?.tenantId) return auth.tenantId;
    const row = await this.db.system('github connector: resolve connection tenant', (tx) =>
      tx.integrationConnection.findUnique({ where: { id: connectionId }, select: { tenantId: true } }),
    );
    return row?.tenantId ?? null;
  }
}
