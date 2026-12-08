import { BadRequestException, Injectable } from '@nestjs/common';
import { INTEGRATION_PROVIDER_BY_KEY, JIRA_API_TOKEN_URL, jiraConnectSchema, type ConnectIntegrationInput, type ConnectIntegrationResultDto } from '@splec/shared';
import { requireAuth } from '../../../core/auth/auth.decorators';
import { currentAuth } from '../../../core/context/request-context';
import { Db } from '../../../core/db/db.service';
import type { Connector, ConnectorHealth } from '../../platform/integrations/connector';
import { ConnectionStore, jsonStr } from '../connection-store';
import { ProviderHttpError, errorText, toClientError } from '../http';
import { parseConnectInput } from '../validation';
import { JiraClient, type JiraCredentials } from './jira.client';

const PASSWORD_MESSAGE = `Atlassian account passwords are never accepted. Create an API token at ${JIRA_API_TOKEN_URL} and use it instead.`;

/**
 * Jira Cloud connector (Beta): site URL + account email + API token (revocable; passwords are never
 * accepted), validated against `/rest/api/3/myself` and stored encrypted. One connection per company.
 */
@Injectable()
export class JiraConnector implements Connector {
  readonly key = 'jira';
  readonly provider = INTEGRATION_PROVIDER_BY_KEY.jira;

  constructor(
    private readonly db: Db,
    private readonly store: ConnectionStore,
    private readonly client: JiraClient,
  ) {}

  async connect(tenantId: string, input: ConnectIntegrationInput): Promise<ConnectIntegrationResultDto> {
    const auth = requireAuth();
    if ('password' in input) throw new BadRequestException({ message: PASSWORD_MESSAGE, code: 'PASSWORD_NOT_ACCEPTED' });
    const { siteUrl, email, apiToken } = parseConnectInput(jiraConnectSchema, input);
    let me: Awaited<ReturnType<JiraClient['myself']>>;
    try {
      me = await this.client.myself(siteUrl, { email, apiToken });
    } catch (err) {
      throw toClientError(err, {
        unauthorized: `Jira rejected these credentials. Check the email address and API token (account passwords are not accepted).`,
        forbidden: 'Jira refused access for this account. Make sure it can sign in to this site.',
        notFound: `No Jira Cloud site responded at ${siteUrl}. Check the address.`,
      });
    }
    if (!me?.accountId) throw new BadRequestException({ message: `${siteUrl} did not respond like a Jira Cloud site.`, code: 'JIRA_INVALID_SITE' });
    return this.db.tenant(async (tx) => {
      await this.store.lock(tx, tenantId, this.key);
      const existing = await this.store.find(tx, tenantId, this.key);
      if (!existing) await this.store.assertWithinPlanLimit(tx, tenantId);
      const data = {
        status: 'CONNECTED' as const,
        displayName: new URL(siteUrl).hostname,
        config: { siteUrl, accountName: me.displayName ?? email, accountId: me.accountId, timeZone: me.timeZone ?? null },
        credentialsEnc: this.store.encrypt({ email, apiToken }),
        externalAccountId: me.accountId,
        scopes: [],
        lastError: null,
      };
      const row = existing
        ? await tx.integrationConnection.update({ where: { id: existing.id }, data })
        : await tx.integrationConnection.create({ data: { ...data, tenantId, provider: this.key, connectedById: auth.userId } });
      return {
        provider: this.key,
        next: 'connected',
        url: '/integrations/jira',
        connection: await this.store.toConnectionDto(tx, row),
        message: `Connected to ${data.displayName} as ${data.config.accountName}.`,
      };
    });
  }

  /** Jira API tokens can only be revoked by their owner at id.atlassian.com — Elqyra wipes its encrypted copy. Links are kept for history. */
  async disconnect(connectionId: string): Promise<void> {
    const tenantId = await this.tenantOf(connectionId);
    if (!tenantId) return;
    await this.db.tenant((tx) => tx.integrationConnection.updateMany({ where: { id: connectionId, tenantId }, data: { credentialsEnc: null } }), { tenantId });
  }

  async healthCheck(connectionId: string): Promise<ConnectorHealth> {
    const tenantId = await this.tenantOf(connectionId);
    if (!tenantId) return { ok: false, message: 'Connection not found' };
    const connection = await this.db.tenant((tx) => tx.integrationConnection.findFirst({ where: { id: connectionId, tenantId } }), { tenantId });
    const creds = connection ? this.store.decrypt<JiraCredentials>(connection) : null;
    const site = connection ? jsonStr(connection.config, 'siteUrl') : null;
    if (!creds || !site) return { ok: false, message: 'No credentials stored — reconnect Jira' };
    try {
      const me = await this.client.myself(site, creds);
      return { ok: true, message: `Authenticated as ${me.displayName ?? me.accountId}` };
    } catch (err) {
      return { ok: false, message: err instanceof ProviderHttpError && err.status === 401 ? 'Jira rejected the API token' : errorText(err) };
    }
  }

  private async tenantOf(connectionId: string): Promise<string | null> {
    const auth = currentAuth();
    if (auth?.tenantId) return auth.tenantId;
    const row = await this.db.system('jira connector: resolve connection tenant', (tx) =>
      tx.integrationConnection.findUnique({ where: { id: connectionId }, select: { tenantId: true } }),
    );
    return row?.tenantId ?? null;
  }
}
