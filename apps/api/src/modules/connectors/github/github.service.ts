import { Injectable } from '@nestjs/common';
import type { Prisma, RepositoryLink } from '@prisma/client';
import {
  type GithubRepoDto,
  type GithubStatusDto,
  type InboundWebhookEventDto,
  type InboundWebhookStatusValue,
  type LinkRepositoryInput,
  type LinkRepositoryResultDto,
  type ProjectRepositoriesDto,
  type RepositoryLinkDto,
} from '@splec/shared';
import { AuditService } from '../../../core/audit/audit.service';
import { requireAuth } from '../../../core/auth/auth.decorators';
import { CryptoService } from '../../../core/crypto/crypto.service';
import { Db, type Tx } from '../../../core/db/db.service';
import { assertFound, conflict } from '../../../core/errors/app-errors';
import { DeliveryAccess } from '../../delivery/delivery-access';
import { ConnectionStore, jsonStr } from '../connection-store';
import { ProviderHttpError, errorText, toClientError } from '../http';
import { GithubClient, type GithubRepo } from './github.client';
import { githubWebhookUrl, type GithubCredentials } from './github.connector';

const PROVIDER = 'github';
const linkInclude = { project: { select: { id: true, code: true, name: true } } } satisfies Prisma.RepositoryLinkInclude;
type LinkRow = Prisma.RepositoryLinkGetPayload<{ include: typeof linkInclude }>;

const TOKEN_REJECTED = 'GitHub rejected the stored token (expired or revoked). Reconnect GitHub with a new token.';

function hookFailureReason(err: unknown): string {
  if (err instanceof ProviderHttpError) {
    if (err.status === 403 || err.status === 404) return 'the token needs the "Webhooks: Read and write" permission on this repository';
    if (err.status === 422) return err.message.replace(/^GitHub returned HTTP 422: ?/, '') || 'GitHub rejected the webhook configuration';
  }
  return errorText(err);
}

/** GitHub account status, accessible repositories, repository ↔ project links and the inbound delivery log. */
@Injectable()
export class GithubService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly store: ConnectionStore,
    private readonly client: GithubClient,
    private readonly access: DeliveryAccess,
  ) {}

  status(): Promise<GithubStatusDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const c = await this.store.find(tx, auth.tenantId!, PROVIDER);
      const repositoryCount = await tx.repositoryLink.count({ where: { tenantId: auth.tenantId!, provider: PROVIDER, project: { deletedAt: null } } });
      return {
        connection: c
          ? {
              id: c.id,
              status: c.status,
              login: jsonStr(c.config, 'login') ?? c.displayName?.replace(/^@/, '') ?? 'unknown',
              avatarUrl: jsonStr(c.config, 'avatarUrl'),
              lastError: c.lastError,
              connectedAt: c.createdAt.toISOString(),
              connectedBy: await this.store.connectedByName(tx, c.connectedById),
            }
          : null,
        repositoryCount,
        webhookBaseUrl: githubWebhookUrl('').replace(/\/$/, ''),
      };
    });
  }

  async repos(): Promise<GithubRepoDto[]> {
    const auth = requireAuth();
    const { connection, credentials } = await this.store.require<GithubCredentials>(PROVIDER);
    let repos: GithubRepo[];
    try {
      repos = await this.client.listRepos(credentials.token);
    } catch (err) {
      throw await this.fail(connection, err);
    }
    return this.db.tenant(async (tx) => {
      if (connection.status === 'ERROR') await this.store.recordSuccess(tx, connection);
      const links = await tx.repositoryLink.findMany({ where: { tenantId: auth.tenantId!, provider: PROVIDER, project: { deletedAt: null } }, include: linkInclude });
      const byName = new Map(links.map((l) => [l.repoFullName.toLowerCase(), l.project]));
      return repos
        .filter((r) => !r.archived)
        .map((r) => ({
          id: r.id,
          name: r.name,
          fullName: r.full_name,
          private: r.private,
          defaultBranch: r.default_branch ?? null,
          url: r.html_url,
          linkedProject: byName.get(r.full_name.toLowerCase()) ?? null,
        }));
    });
  }

  /** Every linked repository in the company (integration settings page). */
  links(): Promise<RepositoryLinkDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.repositoryLink.findMany({
        where: { tenantId: auth.tenantId!, provider: PROVIDER, project: { deletedAt: null } },
        include: linkInclude,
        orderBy: [{ repoFullName: 'asc' }],
        take: 500,
      });
      return Promise.all(rows.map((r) => this.toLinkDto(tx, r)));
    });
  }

  projectRepositories(projectId: string): Promise<ProjectRepositoriesDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.access.visibleProject(tx, auth, projectId);
      const [connection, rows] = await Promise.all([
        this.store.find(tx, auth.tenantId!, PROVIDER),
        tx.repositoryLink.findMany({ where: { tenantId: auth.tenantId!, provider: PROVIDER, projectId }, include: linkInclude, orderBy: { repoFullName: 'asc' } }),
      ]);
      const repositories: RepositoryLinkDto[] = [];
      for (const r of rows) repositories.push(await this.toLinkDto(tx, r));
      return { githubConnected: !!connection?.credentialsEnc, repositories };
    });
  }

  async link(projectId: string, input: LinkRepositoryInput): Promise<LinkRepositoryResultDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    await this.db.tenant((tx) => this.access.visibleProject(tx, auth, projectId));
    const { connection, credentials } = await this.store.require<GithubCredentials>(PROVIDER);
    let repo: GithubRepo;
    try {
      repo = await this.client.getRepo(credentials.token, input.repoFullName);
    } catch (err) {
      throw await this.fail(connection, err, { notFound: `Repository ${input.repoFullName} was not found, or the token can't access it.` });
    }
    const fullName = repo.full_name;
    const secret = this.crypto.randomToken(32);
    const { link, stale } = await this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, projectId);
      const existing = await tx.repositoryLink.findFirst({
        where: { tenantId, provider: PROVIDER, repoFullName: { equals: fullName, mode: 'insensitive' } },
        include: { project: { select: { code: true, deletedAt: true } } },
      });
      let stale: RepositoryLink | null = null;
      if (existing) {
        if (!existing.project.deletedAt) {
          throw conflict(
            existing.projectId === projectId ? `${fullName} is already linked to this project` : `${fullName} is already linked to project ${existing.project.code}`,
            'REPOSITORY_ALREADY_LINKED',
          );
        }
        // The previous project was deleted — replace its link.
        await tx.repositoryLink.delete({ where: { id: existing.id } });
        stale = existing;
      }
      const link = await tx.repositoryLink.create({
        data: { tenantId, connectionId: connection.id, projectId, provider: PROVIDER, repoFullName: fullName, webhookSecretEnc: this.crypto.encrypt(secret) },
        include: linkInclude,
      });
      await this.audit.record(tx, {
        action: 'github.repository_linked',
        entityType: 'project',
        entityId: projectId,
        summary: `Linked GitHub repository ${fullName} to ${project.code}`,
        changes: { repository: fullName, repositoryLinkId: link.id },
      });
      return { link, stale };
    });
    if (stale) await this.client.deleteHookByUrl(credentials.token, stale.repoFullName, githubWebhookUrl(stale.id)).catch(() => false);

    const webhookUrl = githubWebhookUrl(link.id);
    let reason: string | null = null;
    try {
      await this.client.createHook(credentials.token, fullName, { url: webhookUrl, secret });
    } catch (err) {
      reason = hookFailureReason(err);
    }
    const repository = await this.db.tenant((tx) => this.toLinkDto(tx, link));
    return {
      repository,
      webhookCreated: reason === null,
      webhookUrl,
      secret: reason === null ? null : secret,
      message:
        reason === null
          ? `Webhook created on ${fullName}. New commits, pull requests and CI runs will appear in Elqyra.`
          : `Repository linked, but Elqyra couldn't create the webhook: ${reason}. Add it manually in GitHub (Settings → Webhooks) with the URL and secret below.`,
    };
  }

  async unlink(projectId: string, linkId: string): Promise<void> {
    const auth = requireAuth();
    const removed = await this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, projectId);
      const link = assertFound(await tx.repositoryLink.findFirst({ where: { id: linkId, tenantId: auth.tenantId!, projectId, provider: PROVIDER } }), 'Repository link');
      const connection = await tx.integrationConnection.findFirst({ where: { id: link.connectionId, tenantId: auth.tenantId! } });
      await tx.repositoryLink.delete({ where: { id: link.id } });
      await this.audit.record(tx, {
        action: 'github.repository_unlinked',
        entityType: 'project',
        entityId: projectId,
        summary: `Unlinked GitHub repository ${link.repoFullName} from ${project.code}`,
        changes: { repository: link.repoFullName, repositoryLinkId: link.id },
      });
      return { link, token: connection ? this.store.decrypt<GithubCredentials>(connection)?.token : null };
    });
    if (removed.token) await this.client.deleteHookByUrl(removed.token, removed.link.repoFullName, githubWebhookUrl(removed.link.id)).catch(() => false);
  }

  events(limit: number): Promise<InboundWebhookEventDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.inboundWebhookEvent.findMany({ where: { tenantId: auth.tenantId!, provider: PROVIDER }, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: limit });
      return rows.map((e) => ({
        id: e.id,
        eventType: e.eventType,
        deliveryId: jsonStr(e.payload, 'deliveryId'),
        status: e.status as InboundWebhookStatusValue,
        signatureValid: e.signatureValid,
        repoFullName: jsonStr(e.payload, 'repo'),
        summary: jsonStr(e.payload, 'summary'),
        error: e.error,
        receivedAt: e.receivedAt.toISOString(),
        processedAt: e.processedAt?.toISOString() ?? null,
      }));
    });
  }

  private async toLinkDto(tx: Tx, link: LinkRow): Promise<RepositoryLinkDto> {
    const last = await tx.inboundWebhookEvent.findFirst({
      where: { tenantId: link.tenantId, provider: PROVIDER, payload: { path: ['repositoryLinkId'], equals: link.id } },
      orderBy: { receivedAt: 'desc' },
      select: { receivedAt: true, eventType: true, status: true, signatureValid: true },
    });
    return {
      id: link.id,
      repoFullName: link.repoFullName,
      url: `https://github.com/${link.repoFullName}`,
      project: link.project,
      webhookUrl: githubWebhookUrl(link.id),
      webhookSecretSet: !!link.webhookSecretEnc,
      lastDelivery: last ? { at: last.receivedAt.toISOString(), eventType: last.eventType, status: last.status as InboundWebhookStatusValue, signatureValid: last.signatureValid } : null,
      createdAt: link.createdAt.toISOString(),
    };
  }

  /** Flags a rejected token on the connection, then maps the failure for the client. */
  private async fail(connection: { id: string; tenantId: string; provider: string }, err: unknown, hints: { notFound?: string } = {}) {
    if (err instanceof ProviderHttpError && err.status === 401) await this.store.recordError(connection, TOKEN_REJECTED);
    return toClientError(err, { unauthorized: TOKEN_REJECTED, notFound: hints.notFound, forbidden: "GitHub denied access. Check the token's repository access and permissions." });
  }
}
