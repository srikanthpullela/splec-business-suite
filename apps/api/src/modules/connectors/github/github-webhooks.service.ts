import { BadRequestException, HttpException, Injectable, InternalServerErrorException, Logger, UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { CryptoService } from '../../../core/crypto/crypto.service';
import { Db, type Tx } from '../../../core/db/db.service';
import { notFound } from '../../../core/errors/app-errors';
import { isUniqueViolation, jsonObj } from '../connection-store';
import { errorText } from '../http';
import { extractTaskKeys, mergeTaskKeys, type TaskKeyRef } from '../task-keys';
import { verifyGithubSignature } from './github-signature';

const PROVIDER = 'github';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DELIVERY_ID = /^[A-Za-z0-9-]{1,100}$/;
const SHA = /^[0-9a-f]{40,64}$/i;
const MAX_COMMITS = 200;
const MAX_KEYS = 500;
const PR_ACTIONS = new Set(['opened', 'edited', 'closed', 'reopened', 'synchronize', 'ready_for_review', 'converted_to_draft']);
const RUN_ACTIONS = new Set(['requested', 'in_progress', 'completed']);
/** Invalid-signature deliveries recorded per tenant per 5 minutes (the endpoint is public). */
const INVALID_LOG_LIMIT = 20;

type Json = Record<string, unknown>;
type LinkCtx = { id: string; tenantId: string; projectId: string; connectionId: string; repoFullName: string };
type Outcome = { status: 'PROCESSED' | 'IGNORED'; summary: string; linked: string[] };
export type WebhookAck = { ok: true; status: 'PROCESSED' | 'IGNORED' | 'DUPLICATE' };

const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.length ? v : null);
const date = (v: unknown): Date | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const firstLine = (s: string) => s.split(/\r?\n/, 1)[0]!.trim();
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function header(headers: IncomingHttpHeaders, name: string): string | null {
  const v = headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' && s.length ? s.trim() : null;
}

function parsePayload(raw: Buffer, contentType: string | null): Json {
  let text = raw.toString('utf8');
  if (contentType?.includes('application/x-www-form-urlencoded')) text = new URLSearchParams(text).get('payload') ?? '';
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Json;
  } catch {
    // fall through
  }
  throw new BadRequestException({ message: 'Webhook body must be a JSON object', code: 'INVALID_PAYLOAD' });
}

/**
 * Receives GitHub deliveries for one repository link: verifies `X-Hub-Signature-256` over the raw body,
 * de-duplicates by `X-GitHub-Delivery` and links commits / pull requests to tasks by key and workflow
 * runs to the linked project. Every write is an idempotent upsert on ExternalLink's unique key.
 */
@Injectable()
export class GithubWebhooksService {
  private readonly logger = new Logger('GithubWebhooks');

  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
  ) {}

  async receive(repositoryLinkId: string, headers: IncomingHttpHeaders, rawBody: Buffer | undefined): Promise<WebhookAck> {
    if (!UUID.test(repositoryLinkId)) throw notFound('Repository link');
    const link = await this.db.system('github webhook: resolve repository link by id from the public delivery URL', (tx) =>
      tx.repositoryLink.findUnique({
        where: { id: repositoryLinkId },
        select: { id: true, tenantId: true, projectId: true, connectionId: true, provider: true, repoFullName: true, webhookSecretEnc: true },
      }),
    );
    if (!link || link.provider !== PROVIDER) throw notFound('Repository link');
    const tenantId = link.tenantId;
    const event = header(headers, 'x-github-event')?.slice(0, 64) ?? null;
    const deliveryId = header(headers, 'x-github-delivery');
    const body = rawBody ?? Buffer.alloc(0);

    let secret: string | null = null;
    try {
      secret = link.webhookSecretEnc ? this.crypto.decrypt(link.webhookSecretEnc) : null;
    } catch {
      secret = null;
    }
    if (!verifyGithubSignature(body, secret, header(headers, 'x-hub-signature-256'))) {
      await this.recordInvalid(link, event, deliveryId);
      throw new UnauthorizedException({ message: 'Invalid webhook signature', code: 'INVALID_SIGNATURE' });
    }
    if (!deliveryId || !DELIVERY_ID.test(deliveryId)) throw new BadRequestException({ message: 'Missing or invalid X-GitHub-Delivery header', code: 'INVALID_DELIVERY' });
    if (!event || !/^[a-z_]+$/.test(event)) throw new BadRequestException({ message: 'Missing or invalid X-GitHub-Event header', code: 'INVALID_EVENT' });
    const payload = parsePayload(body, header(headers, 'content-type'));
    const action = str(payload.action);
    const base = { repositoryLinkId: link.id, repo: link.repoFullName, deliveryId, action };
    const unique = { tenantId_provider_eventId: { tenantId, provider: PROVIDER, eventId: deliveryId } };

    try {
      return await this.db.tenant(
        async (tx): Promise<WebhookAck> => {
          const existing = await tx.inboundWebhookEvent.findUnique({ where: unique, select: { id: true, status: true } });
          // Redeliveries of failed events are processed again; everything else is a no-op.
          if (existing && existing.status !== 'FAILED' && existing.status !== 'RECEIVED') return { ok: true, status: 'DUPLICATE' };
          const record = existing
            ? await tx.inboundWebhookEvent.update({ where: { id: existing.id }, data: { status: 'RECEIVED', error: null }, select: { id: true } })
            : await tx.inboundWebhookEvent.create({
                data: { tenantId, provider: PROVIDER, eventId: deliveryId, eventType: event, signatureValid: true, status: 'RECEIVED', payload: base },
                select: { id: true },
              });
          const outcome = await this.process(tx, link, event, payload);
          await tx.inboundWebhookEvent.update({
            where: { id: record.id },
            data: { status: outcome.status, processedAt: new Date(), payload: { ...base, summary: outcome.summary, linked: outcome.linked } },
          });
          return { ok: true, status: outcome.status };
        },
        { tenantId },
      );
    } catch (err) {
      if (isUniqueViolation(err)) return { ok: true, status: 'DUPLICATE' };
      this.logger.warn(`GitHub delivery ${deliveryId} (${event}) failed: ${(err as Error)?.message}`);
      const error = err instanceof HttpException ? errorText(err) : 'Processing failed — redeliver from GitHub to retry';
      await this.db
        .tenant(
          (tx) =>
            tx.inboundWebhookEvent.upsert({
              where: unique,
              create: { tenantId, provider: PROVIDER, eventId: deliveryId, eventType: event, signatureValid: true, status: 'FAILED', error, payload: base },
              update: { status: 'FAILED', error },
            }),
          { tenantId },
        )
        .catch(() => undefined);
      if (err instanceof HttpException) throw err;
      throw new InternalServerErrorException({ message: 'Webhook processing failed', code: 'WEBHOOK_FAILED' });
    }
  }

  private async recordInvalid(link: LinkCtx, event: string | null, deliveryId: string | null) {
    await this.db
      .tenant(
        async (tx) => {
          const recent = await tx.inboundWebhookEvent.count({
            where: { tenantId: link.tenantId, provider: PROVIDER, signatureValid: false, receivedAt: { gte: new Date(Date.now() - 5 * 60_000) } },
          });
          if (recent >= INVALID_LOG_LIMIT) return;
          await tx.inboundWebhookEvent.create({
            data: {
              tenantId: link.tenantId,
              provider: PROVIDER,
              // Never the claimed delivery id: a forged request must not be able to "consume" a real delivery.
              eventId: `invalid:${randomUUID()}`,
              eventType: event && /^[a-z_]+$/.test(event) ? event : null,
              signatureValid: false,
              status: 'IGNORED',
              error: 'Invalid signature',
              payload: {
                repositoryLinkId: link.id,
                repo: link.repoFullName,
                deliveryId: deliveryId && DELIVERY_ID.test(deliveryId) ? deliveryId : null,
                summary: 'Rejected — signature did not match the webhook secret',
              },
            },
          });
        },
        { tenantId: link.tenantId },
      )
      .catch(() => undefined);
  }

  private process(tx: Tx, link: LinkCtx, event: string, payload: Json): Promise<Outcome> {
    switch (event) {
      case 'ping':
        return Promise.resolve({ status: 'PROCESSED', summary: 'Ping — GitHub can reach Elqyra', linked: [] });
      case 'push':
        return this.onPush(tx, link, payload);
      case 'pull_request':
        return this.onPullRequest(tx, link, payload);
      case 'workflow_run':
        return this.onWorkflowRun(tx, link, payload);
      default:
        return Promise.resolve({ status: 'IGNORED', summary: `Ignored "${event}" event`, linked: [] });
    }
  }

  private async onPush(tx: Tx, link: LinkCtx, payload: Json): Promise<Outcome> {
    const ref = str(payload.ref) ?? '';
    if (!ref.startsWith('refs/heads/')) return { status: 'IGNORED', summary: `Ignored push to ${ref || 'unknown ref'}`, linked: [] };
    const branch = ref.slice('refs/heads/'.length);
    const commits = (Array.isArray(payload.commits) ? payload.commits : [])
      .map(obj)
      .filter((c) => typeof c.id === 'string' && SHA.test(c.id))
      .slice(0, MAX_COMMITS);
    const parsed = commits.map((c) => ({ c, message: str(c.message) ?? '', keys: extractTaskKeys(str(c.message)) }));
    const tasks = await this.resolveTasks(tx, link.tenantId, mergeTaskKeys(...parsed.map((p) => p.keys)));
    const linked = new Set<string>();
    for (const { c, message, keys } of parsed) {
      const sha = (c.id as string).toLowerCase();
      const author = obj(c.author);
      const title = firstLine(message).slice(0, 300) || sha.slice(0, 7);
      for (const k of keys) {
        const task = tasks.get(k.key);
        if (!task) continue;
        linked.add(k.key);
        const created = await this.upsert(
          tx,
          { tenantId: link.tenantId, connectionId: link.connectionId, externalType: 'commit', externalId: sha, entityType: 'task', entityId: task.id },
          {
            url: str(c.url),
            title,
            state: null,
            occurredAt: date(c.timestamp),
            data: { sha, message: message.slice(0, 2000), author: str(author.name), authorLogin: str(author.username), branch, repo: link.repoFullName },
          },
          false,
        );
        if (created) {
          await tx.taskActivity.create({
            data: {
              tenantId: link.tenantId,
              taskId: task.id,
              actorId: null,
              type: 'COMMIT_LINKED',
              data: { sha, shortSha: sha.slice(0, 7), message: title, url: str(c.url), repo: link.repoFullName, branch, author: str(author.name) },
            },
          });
        }
      }
    }
    const keys = [...linked];
    return {
      status: 'PROCESSED',
      summary: `Push to ${branch} · ${plural(commits.length, 'commit')} · ${keys.length ? `linked to ${keys.slice(0, 5).join(', ')}${keys.length > 5 ? '…' : ''}` : 'no task keys matched'}`,
      linked: keys,
    };
  }

  private async onPullRequest(tx: Tx, link: LinkCtx, payload: Json): Promise<Outcome> {
    const action = str(payload.action) ?? '';
    const pr = obj(payload.pull_request);
    const number = Number(pr.number);
    if (!PR_ACTIONS.has(action) || !Number.isInteger(number) || number < 1) return { status: 'IGNORED', summary: `Ignored pull request ${action || 'event'}`, linked: [] };
    const merged = pr.merged === true || !!str(pr.merged_at);
    const prState = merged ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
    const title = (str(pr.title) ?? `Pull request #${number}`).slice(0, 300);
    const branch = str(obj(pr.head).ref);
    const keys = mergeTaskKeys(extractTaskKeys(title), extractTaskKeys(str(pr.body)), extractTaskKeys(branch, { caseInsensitive: true }));
    const tasks = await this.resolveTasks(tx, link.tenantId, keys);
    const externalId = `${link.repoFullName}#${number}`;
    const fields = {
      url: str(pr.html_url),
      title,
      state: prState,
      occurredAt: date(pr.created_at),
      data: {
        number,
        repo: link.repoFullName,
        branch,
        base: str(obj(pr.base).ref),
        author: str(obj(pr.user).login),
        draft: pr.draft === true,
        merged,
        mergedAt: str(pr.merged_at),
        closedAt: str(pr.closed_at),
      },
    };
    // Keep the state of every task already linked to this PR current (even if its key was edited out).
    await tx.externalLink.updateMany({ where: { tenantId: link.tenantId, provider: PROVIDER, externalType: 'pull_request', externalId }, data: fields });
    for (const task of tasks.values()) {
      await this.upsert(tx, { tenantId: link.tenantId, connectionId: link.connectionId, externalType: 'pull_request', externalId, entityType: 'task', entityId: task.id }, fields, true);
    }
    const linked = [...tasks.keys()];
    return {
      status: 'PROCESSED',
      summary: `PR #${number} ${action}${merged ? ' (merged)' : ''} · ${linked.length ? `linked to ${linked.slice(0, 5).join(', ')}` : 'no task keys matched'}`,
      linked,
    };
  }

  private async onWorkflowRun(tx: Tx, link: LinkCtx, payload: Json): Promise<Outcome> {
    const action = str(payload.action) ?? '';
    const run = obj(payload.workflow_run);
    const runId = typeof run.id === 'number' || typeof run.id === 'string' ? String(run.id) : '';
    if (!RUN_ACTIONS.has(action) || !/^\d{1,20}$/.test(runId)) return { status: 'IGNORED', summary: `Ignored workflow run ${action || 'event'}`, linked: [] };
    const status = str(run.status) ?? (action === 'completed' ? 'completed' : 'queued');
    const conclusion = status === 'completed' ? (str(run.conclusion) ?? 'neutral') : null;
    const attempt = Number(run.run_attempt) || 1;
    const name = (str(run.name) ?? str(obj(payload.workflow).name) ?? 'Workflow').slice(0, 120);
    const branch = str(run.head_branch);
    const key = { tenantId: link.tenantId, connectionId: link.connectionId, externalType: 'workflow_run', externalId: runId, entityType: 'project', entityId: link.projectId };

    const existing = await tx.externalLink.findFirst({
      where: { tenantId: key.tenantId, provider: PROVIDER, externalType: key.externalType, externalId: runId, entityType: 'project', entityId: link.projectId },
      select: { data: true },
    });
    const prev = jsonObj(existing?.data);
    if (existing && prev.status === 'completed' && status !== 'completed' && attempt <= (Number(prev.runAttempt) || 1)) {
      return { status: 'IGNORED', summary: `Out-of-order "${status}" event for run #${Number(run.run_number) || runId} ignored`, linked: [] };
    }
    await this.upsert(
      tx,
      key,
      {
        url: str(run.html_url),
        title: (branch ? `${name} · ${branch}` : name).slice(0, 300),
        state: conclusion ?? status,
        occurredAt: date(run.run_started_at) ?? date(run.created_at),
        data: {
          workflow: name,
          runNumber: Number(run.run_number) || null,
          runAttempt: attempt,
          status,
          conclusion,
          branch,
          sha: str(run.head_sha),
          event: str(run.event),
          actor: str(obj(run.actor).login),
          repo: link.repoFullName,
          completedAt: status === 'completed' ? str(run.updated_at) : null,
        },
      },
      true,
    );
    return {
      status: 'PROCESSED',
      summary: `Workflow "${name}"${branch ? ` on ${branch}` : ''} ${conclusion ? `completed: ${conclusion}` : status.replace(/_/g, ' ')}`,
      linked: [],
    };
  }

  /** Resolves task keys to live tasks of any project in the tenant whose code matches the key prefix. */
  private async resolveTasks(tx: Tx, tenantId: string, keys: TaskKeyRef[]): Promise<Map<string, { id: string }>> {
    const out = new Map<string, { id: string }>();
    const wanted = keys.slice(0, MAX_KEYS);
    if (!wanted.length) return out;
    const projects = await tx.project.findMany({ where: { tenantId, deletedAt: null, code: { in: [...new Set(wanted.map((k) => k.code))] } }, select: { id: true, code: true } });
    if (!projects.length) return out;
    const idByCode = new Map(projects.map((p) => [p.code, p.id]));
    const codeById = new Map(projects.map((p) => [p.id, p.code]));
    const pairs = wanted.filter((k) => idByCode.has(k.code)).map((k) => ({ projectId: idByCode.get(k.code)!, number: k.number }));
    if (!pairs.length) return out;
    const tasks = await tx.task.findMany({ where: { tenantId, deletedAt: null, OR: pairs }, select: { id: true, number: true, projectId: true } });
    for (const t of tasks) out.set(`${codeById.get(t.projectId)}-${t.number}`, { id: t.id });
    return out;
  }

  /** Insert-if-absent on ExternalLink's unique key (race-safe); optionally refreshes an existing row. Returns true when inserted. */
  private async upsert(
    tx: Tx,
    key: { tenantId: string; connectionId: string; externalType: string; externalId: string; entityType: string; entityId: string },
    fields: { url: string | null; title: string; state: string | null; occurredAt: Date | null; data: Prisma.InputJsonObject },
    refresh: boolean,
  ): Promise<boolean> {
    const { count } = await tx.externalLink.createMany({ data: [{ ...key, provider: PROVIDER, ...fields }], skipDuplicates: true });
    if (count === 0 && refresh) {
      await tx.externalLink.updateMany({
        where: { tenantId: key.tenantId, provider: PROVIDER, externalType: key.externalType, externalId: key.externalId, entityType: key.entityType, entityId: key.entityId },
        data: fields,
      });
    }
    return count > 0;
  }
}
