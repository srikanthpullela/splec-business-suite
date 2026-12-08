import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import type { IntegrationConnection, Prisma } from '@prisma/client';
import {
  createProjectSchema,
  normalizeJiraSiteUrl,
  PROJECT_CODE_REGEX,
  type JiraImportedProjectDto,
  type JiraImportInput,
  type JiraImportResultDto,
  type JiraProjectDto,
  type JiraStatusDto,
  type JiraSyncProjectResultDto,
  type JiraSyncResultDto,
  type ProjectRefDto,
  type TaskStatus,
} from '@splec/shared';
import { dateOnly, toDate } from '../../../common/serialize';
import { AuditService } from '../../../core/audit/audit.service';
import { requireAuth } from '../../../core/auth/auth.decorators';
import type { AuthContext } from '../../../core/context/request-context';
import { Db, type Tx } from '../../../core/db/db.service';
import { conflict, forbidden } from '../../../core/errors/app-errors';
import { DeliveryAccess } from '../../delivery/delivery-access';
import { dedupeProjectCode } from '../../delivery/project-code';
import { ProjectsService } from '../../delivery/projects.service';
import { ConnectionStore, jsonObj, jsonStr } from '../connection-store';
import { ProviderHttpError, errorText, toClientError, type ProviderErrorHints } from '../http';
import { JiraClient, type JiraCredentials, type JiraProject } from './jira.client';
import { formatJqlDateTime, mapJiraIssue, statusCategoryOf, type JiraIssue, type MappedJiraIssue } from './jira-mapping';

const PROVIDER = 'jira';
/** Incremental syncs re-read a few minutes before the watermark (clock skew, minute-precision JQL). */
const SYNC_OVERLAP_MS = 5 * 60_000;
const POSITION_STEP = 1024;
const TOKEN_REJECTED = 'Jira rejected the stored API token (revoked or expired). Reconnect Jira with a new API token.';

const parseIso = (v: string | null): Date | null => (v && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);

const taskLiteSelect = {
  id: true,
  projectId: true,
  number: true,
  title: true,
  type: true,
  status: true,
  priority: true,
  dueDate: true,
  parentId: true,
  epicId: true,
  deletedAt: true,
} satisfies Prisma.TaskSelect;
type TaskLite = Prisma.TaskGetPayload<{ select: typeof taskLiteSelect }>;

interface RunCtx {
  tenantId: string;
  actorId: string | null;
  connectionId: string;
  site: string;
  project: { id: string; code: string; managerId: string | null };
  /** Jira issue id → linked task in the target project. */
  issueTask: Map<string, TaskLite>;
  positions: Map<TaskStatus, number>;
  assignees: Map<string, string | null>;
  counts: { created: number; updated: number; skipped: number };
  /** Latest `created` timestamp processed (resume cursor when a run hits the issue cap). */
  lastCreated: Date | null;
}

function siteOf(connection: IntegrationConnection): string {
  const site = normalizeJiraSiteUrl(jsonStr(connection.config, 'siteUrl') ?? '');
  if (!site) throw new BadRequestException({ message: 'The Jira connection has no valid site URL. Reconnect Jira.', code: 'NOT_CONNECTED' });
  return site;
}

function projectName(p: JiraProject): string {
  const name = (p.name ?? '').trim();
  return (name.length >= 2 ? name : `${p.key} (Jira)`).slice(0, 160);
}

/**
 * Imports Jira Cloud projects and issues into Elqyra and keeps them linked. Every issue is tracked by an
 * ExternalLink (jira · issue · issue id → task), so re-imports and syncs update tasks instead of duplicating them.
 */
@Injectable()
export class JiraService {
  /**
   * Issues processed per project per run (keeps a request bounded). A capped run stores a `created` cursor
   * on the project link and the next import/sync continues from there.
   */
  static maxIssuesPerRun = 5000;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly store: ConnectionStore,
    private readonly client: JiraClient,
    private readonly access: DeliveryAccess,
    private readonly projects: ProjectsService,
  ) {}

  status(): Promise<JiraStatusDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const c = await this.store.find(tx, auth.tenantId!, PROVIDER);
      const site = c ? normalizeJiraSiteUrl(jsonStr(c.config, 'siteUrl') ?? '') : null;
      const imported = c && site ? await this.liveProjectLinks(tx, auth.tenantId!, site) : [];
      return {
        connection: c
          ? {
              id: c.id,
              status: c.status,
              siteUrl: site ?? '',
              accountName: jsonStr(c.config, 'accountName'),
              lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
              lastError: c.lastError,
              connectedAt: c.createdAt.toISOString(),
              connectedBy: await this.store.connectedByName(tx, c.connectedById),
            }
          : null,
        importedProjectCount: imported.length,
      };
    });
  }

  async projectsList(): Promise<JiraProjectDto[]> {
    const auth = requireAuth();
    const { connection, credentials } = await this.store.require<JiraCredentials>(PROVIDER);
    const site = siteOf(connection);
    let list: JiraProject[];
    try {
      list = await this.client.listProjects(site, credentials);
    } catch (err) {
      throw await this.providerFailure(connection, err);
    }
    return this.db.tenant(async (tx) => {
      if (connection.status === 'ERROR') await this.store.recordSuccess(tx, connection);
      const imported = new Map<string, ProjectRefDto>();
      for (const l of await this.liveProjectLinks(tx, auth.tenantId!, site)) imported.set(l.jiraProjectId, l.project);
      return list.map((p) => ({ id: String(p.id), key: p.key, name: p.name, projectType: p.projectTypeKey ?? null, importedInto: imported.get(String(p.id)) ?? null }));
    });
  }

  imports(): Promise<JiraImportedProjectDto[]> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const c = await this.store.find(tx, tenantId, PROVIDER);
      const site = c ? normalizeJiraSiteUrl(jsonStr(c.config, 'siteUrl') ?? '') : null;
      const links = await this.liveProjectLinks(tx, tenantId, site);
      if (!links.length) return [];
      const visible = new Set(
        (await tx.project.findMany({ where: { AND: [{ id: { in: links.map((l) => l.project.id) } }, this.access.projectWhere(auth)] }, select: { id: true } })).map((p) => p.id),
      );
      const ids = [...visible];
      const counts = ids.length
        ? await tx.$queryRaw<{ project_id: string; n: bigint }[]>`
            SELECT t.project_id, COUNT(*)::bigint AS n
            FROM external_links l JOIN tasks t ON t.id = l.entity_id
            WHERE l.tenant_id = ${tenantId}::uuid AND l.provider = 'jira' AND l.external_type = 'issue' AND l.entity_type = 'task'
              AND t.deleted_at IS NULL AND t.project_id = ANY(${ids}::uuid[])
            GROUP BY t.project_id`
        : [];
      const countBy = new Map(counts.map((r) => [r.project_id, Number(r.n)]));
      return links
        .filter((l) => visible.has(l.project.id))
        .map((l) => ({
          jiraProjectId: l.jiraProjectId,
          jiraProjectKey: l.key,
          jiraProjectName: l.name,
          url: l.url,
          project: l.project,
          issueCount: countBy.get(l.project.id) ?? 0,
          lastSyncedAt: l.syncedAt?.toISOString() ?? null,
          incomplete: l.incomplete,
        }));
    });
  }

  async import(input: JiraImportInput): Promise<JiraImportResultDto> {
    const auth = requireAuth();
    const { connection, credentials } = await this.store.require<JiraCredentials>(PROVIDER);
    try {
      return await this.importProject(auth, connection, credentials, { jiraProject: input.jiraProjectKey, targetProjectId: input.targetProjectId ?? null, since: null, audit: true });
    } catch (err) {
      throw await this.providerFailure(connection, err, { notFound: `Jira project ${input.jiraProjectKey} was not found, or this account can't browse it.` });
    }
  }

  /** Re-runs the import for every imported project, reading only issues updated since that project's last completed sync. */
  async sync(): Promise<JiraSyncResultDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const { connection, credentials } = await this.store.require<JiraCredentials>(PROVIDER);
    const site = siteOf(connection);
    const startedAt = new Date();
    const links = await this.db.tenant((tx) => this.liveProjectLinks(tx, tenantId, site));
    const projects: JiraSyncProjectResultDto[] = [];
    let authFailed = false;
    for (const l of links) {
      const base = { jiraProjectKey: l.key, projectId: l.project.id, projectCode: l.project.code, created: 0, updated: 0, skipped: 0 };
      if (authFailed) {
        projects.push({ ...base, error: 'Skipped — Jira rejected the credentials' });
        continue;
      }
      try {
        const r = await this.importProject(auth, connection, credentials, { jiraProject: l.jiraProjectId, targetProjectId: l.project.id, since: l.syncedAt, audit: false });
        projects.push({ ...base, jiraProjectKey: r.jiraProjectKey, created: r.created, updated: r.updated, skipped: r.skipped, error: null });
      } catch (err) {
        if (!(err instanceof ProviderHttpError) && !(err instanceof HttpException)) throw err;
        if (err instanceof ProviderHttpError && err.status === 401) authFailed = true;
        const clientErr = toClientError(err, { unauthorized: TOKEN_REJECTED, notFound: `Jira project ${l.key} no longer exists or isn't visible to this account.` });
        projects.push({ ...base, error: errorText(clientErr) });
      }
    }
    const sum = (k: 'created' | 'updated' | 'skipped') => projects.reduce((s, p) => s + p[k], 0);
    const failed = projects.filter((p) => p.error);
    await this.db.tenant(async (tx) => {
      if (failed.length) await tx.integrationConnection.updateMany({ where: { id: connection.id, tenantId }, data: { lastSyncAt: startedAt } });
      else await this.store.recordSuccess(tx, connection, { lastSyncAt: startedAt });
      await this.audit.record(tx, {
        action: 'jira.synced',
        entityType: 'integration_connection',
        entityId: connection.id,
        summary: `Synced ${projects.length} Jira project${projects.length === 1 ? '' : 's'}: ${sum('created')} created, ${sum('updated')} updated, ${sum('skipped')} unchanged${failed.length ? `, ${failed.length} failed` : ''}`,
        changes: { created: sum('created'), updated: sum('updated'), skipped: sum('skipped'), failed: failed.map((f) => f.jiraProjectKey) },
      });
    });
    if (failed.length) await this.store.recordError(connection, `Sync failed for ${failed.map((f) => f.jiraProjectKey).join(', ')}: ${failed[0]!.error}`);
    return { created: sum('created'), updated: sum('updated'), skipped: sum('skipped'), syncedAt: startedAt.toISOString(), projects };
  }

  // ─────────────────────────── Import engine ───────────────────────────

  private async importProject(
    auth: AuthContext,
    connection: IntegrationConnection,
    creds: JiraCredentials,
    opts: { jiraProject: string; targetProjectId: string | null; since: Date | null; audit: boolean },
  ): Promise<JiraImportResultDto> {
    const tenantId = auth.tenantId!;
    const site = siteOf(connection);
    const startedAt = new Date();
    const jp = await this.client.getProject(site, creds, opts.jiraProject);
    const jiraProjectId = String(jp.id);
    const projectUrl = `${site}/browse/${encodeURIComponent(jp.key)}`;

    const target = await this.db.tenant(async (tx) => {
      // Two concurrent first imports of the same Jira project must not create two Elqyra projects.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jira-project:${tenantId}:${site}:${jiraProjectId}`}))`;
      const current = (await this.liveProjectLinks(tx, tenantId, site)).find((l) => l.jiraProjectId === jiraProjectId)?.project ?? null;
      let project: { id: string; code: string; name: string; managerId: string | null };
      let createdProject = false;
      if (opts.targetProjectId) {
        project = await this.access.visibleProject(tx, auth, opts.targetProjectId);
        if (current && current.id !== project.id) {
          throw conflict(`Jira project ${jp.key} is already imported into ${current.code}. Sync it there instead.`, 'ALREADY_IMPORTED');
        }
      } else if (current) {
        project = await this.access.visibleProject(tx, auth, current.id);
      } else {
        if (!auth.permissions.has('projects.create')) {
          throw forbidden('Importing into a new project requires permission to create projects. Choose an existing project instead.');
        }
        const created = await this.projects.create(
          createProjectSchema.parse({
            name: projectName(jp),
            code: await this.codeFor(tx, tenantId, jp.key),
            description: `Imported from Jira project ${jp.key} (${site}).`,
            status: 'IN_PROGRESS',
            tags: ['jira'],
          }),
        );
        project = { id: created.id, code: created.code, name: created.name, managerId: created.manager?.membershipId ?? null };
        createdProject = true;
      }
      await tx.externalLink.createMany({
        data: [
          {
            tenantId,
            connectionId: connection.id,
            provider: PROVIDER,
            externalType: 'project',
            externalId: jiraProjectId,
            entityType: 'project',
            entityId: project.id,
            url: projectUrl,
            title: `${jp.key} · ${jp.name}`.slice(0, 300),
            data: { key: jp.key, name: jp.name, siteUrl: site },
          },
        ],
        skipDuplicates: true,
      });
      const link = await tx.externalLink.findFirst({
        where: { tenantId, provider: PROVIDER, externalType: 'project', externalId: jiraProjectId, entityType: 'project', entityId: project.id },
        select: { data: true },
      });
      return {
        project: { id: project.id, code: project.code, name: project.name, managerId: project.managerId },
        createdProject,
        resumeFrom: parseIso(jsonStr(link?.data, 'resumeFrom')),
        resumeStartedAt: parseIso(jsonStr(link?.data, 'resumeStartedAt')),
      };
    });

    const ctx: RunCtx = {
      tenantId,
      actorId: auth.membershipId,
      connectionId: connection.id,
      site,
      project: target.project,
      issueTask: new Map(),
      positions: new Map(),
      assignees: new Map(),
      counts: { created: 0, updated: 0, skipped: 0 },
      lastCreated: null,
    };
    const tz = jsonStr(connection.config, 'timeZone');
    const since = opts.since ? new Date(opts.since.getTime() - SYNC_OVERLAP_MS) : null;
    const clauses = [`project = ${/^\d+$/.test(jiraProjectId) ? jiraProjectId : `"${jp.key}"`}`];
    if (since) clauses.push(`updated >= "${formatJqlDateTime(since, tz)}"`);
    // Continue a capped run: issues are read oldest first, so resume from the last `created` processed.
    if (target.resumeFrom) clauses.push(`created >= "${formatJqlDateTime(target.resumeFrom, tz)}"`);
    const jql = `${clauses.join(' AND ')} ORDER BY created ASC`;
    let complete = false;
    for await (const page of this.client.searchIssues(site, creds, jql, JiraService.maxIssuesPerRun)) {
      if (page.issues.length) await this.db.tenant((tx) => this.applyPage(tx, ctx, page.issues));
      if (page.last) complete = true;
    }

    const { created, updated, skipped } = ctx.counts;
    await this.db.tenant(async (tx) => {
      const link = await tx.externalLink.findFirst({
        where: { tenantId, provider: PROVIDER, externalType: 'project', externalId: jiraProjectId, entityType: 'project', entityId: ctx.project.id },
      });
      if (link) {
        const { resumeFrom: _resumeFrom, resumeStartedAt: _resumeStartedAt, ...rest } = jsonObj(link.data);
        const identity = { key: jp.key, name: jp.name, siteUrl: site };
        // A capped run keeps the previous watermark and records where to continue; completing the
        // backlog moves the watermark to when it started, so later updates are never missed.
        const data = complete
          ? { ...rest, ...identity, syncedAt: (target.resumeStartedAt ?? startedAt).toISOString() }
          : {
              ...rest,
              ...identity,
              resumeFrom: (ctx.lastCreated ?? target.resumeFrom)?.toISOString() ?? null,
              resumeStartedAt: (target.resumeStartedAt ?? startedAt).toISOString(),
            };
        await tx.externalLink.update({
          where: { id: link.id },
          data: { connectionId: connection.id, url: projectUrl, title: `${jp.key} · ${jp.name}`.slice(0, 300), data: data as Prisma.InputJsonObject },
        });
      }
      await this.store.recordSuccess(tx, connection, { lastSyncAt: startedAt });
      if (opts.audit) {
        await this.audit.record(tx, {
          action: 'jira.project_imported',
          entityType: 'project',
          entityId: ctx.project.id,
          summary: `Imported Jira project ${jp.key} into ${ctx.project.code}: ${created} created, ${updated} updated, ${skipped} unchanged`,
          changes: { jiraProjectKey: jp.key, createdProject: target.createdProject, created, updated, skipped, truncated: !complete },
        });
      }
    });
    return {
      projectId: ctx.project.id,
      projectCode: ctx.project.code,
      projectName: target.project.name,
      jiraProjectKey: jp.key,
      createdProject: target.createdProject,
      created,
      updated,
      skipped,
      truncated: !complete,
    };
  }

  private async applyPage(tx: Tx, ctx: RunCtx, issues: JiraIssue[]) {
    // Serialises concurrent imports/syncs of the same project so an issue is never created twice.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jira-import:${ctx.project.id}`}))`;
    const mapped = issues.filter((i) => i && (typeof i.id === 'string' || typeof i.id === 'number') && typeof i.key === 'string').map(mapJiraIssue);
    for (const m of mapped) if (m.createdAt && (!ctx.lastCreated || m.createdAt > ctx.lastCreated)) ctx.lastCreated = m.createdAt;
    const unknown = [...new Set(mapped.flatMap((m) => (m.parent ? [m.id, m.parent.id] : [m.id])))].filter((id) => !ctx.issueTask.has(id));
    if (unknown.length) await this.loadLinkedTasks(tx, ctx, unknown);
    for (const m of mapped) {
      const existing = ctx.issueTask.get(m.id);
      if (!existing) {
        ctx.issueTask.set(m.id, await this.createTask(tx, ctx, m));
        ctx.counts.created++;
      } else if (existing.deletedAt) {
        // Deleted in Elqyra on purpose — never resurrect it.
        ctx.counts.skipped++;
      } else {
        if (await this.updateTask(tx, ctx, existing, m)) ctx.counts.updated++;
        else ctx.counts.skipped++;
        await tx.externalLink.updateMany({
          where: { tenantId: ctx.tenantId, provider: PROVIDER, externalType: 'issue', externalId: m.id, entityType: 'task', entityId: existing.id },
          data: { connectionId: ctx.connectionId, ...this.issueLinkFields(ctx, m) },
        });
      }
    }
  }

  private async loadLinkedTasks(tx: Tx, ctx: RunCtx, issueIds: string[]) {
    const links = await tx.externalLink.findMany({
      where: { tenantId: ctx.tenantId, provider: PROVIDER, externalType: 'issue', entityType: 'task', externalId: { in: issueIds } },
      select: { externalId: true, entityId: true, data: true },
    });
    const relevant = links.filter((l) => (jsonStr(l.data, 'siteUrl') ?? ctx.site) === ctx.site);
    if (!relevant.length) return;
    const tasks = await tx.task.findMany({ where: { tenantId: ctx.tenantId, projectId: ctx.project.id, id: { in: relevant.map((l) => l.entityId) } }, select: taskLiteSelect });
    const byId = new Map(tasks.map((t) => [t.id, t]));
    for (const l of relevant) {
      const t = byId.get(l.entityId);
      const known = ctx.issueTask.get(l.externalId);
      // Prefer a live task if an issue is (unexpectedly) linked twice.
      if (t && (!known || (known.deletedAt && !t.deletedAt))) ctx.issueTask.set(l.externalId, t);
    }
  }

  private async createTask(tx: Tx, ctx: RunCtx, m: MappedJiraIssue): Promise<TaskLite> {
    const { taskSequence: number } = await tx.project.update({ where: { id: ctx.project.id }, data: { taskSequence: { increment: 1 } }, select: { taskSequence: true } });
    const assigneeId = await this.assigneeFor(tx, ctx, m.assigneeEmail);
    const rel = this.relation(ctx, m, null);
    const task = await tx.task.create({
      data: {
        tenantId: ctx.tenantId,
        projectId: ctx.project.id,
        number,
        title: m.title,
        description: m.description,
        type: m.type,
        status: m.status,
        priority: m.priority ?? 'MEDIUM',
        severity: m.type === 'BUG' ? 'MAJOR' : null,
        assigneeId,
        reporterId: null,
        parentId: rel.parentId,
        epicId: rel.epicId,
        dueDate: m.dueDate ? toDate(m.dueDate) : null,
        labels: m.labels,
        position: await this.nextPosition(tx, ctx, m.status),
        completedAt: m.status === 'DONE' ? (m.resolvedAt ?? new Date()) : null,
      },
      select: taskLiteSelect,
    });
    if (assigneeId) await this.access.ensureProjectMember(tx, ctx.tenantId, ctx.project, assigneeId);
    await tx.taskActivity.create({
      data: { tenantId: ctx.tenantId, taskId: task.id, actorId: ctx.actorId, type: 'CREATED', data: { key: `${ctx.project.code}-${number}`, status: task.status, source: 'jira', jiraKey: m.key } },
    });
    await tx.externalLink.createMany({
      data: [{ tenantId: ctx.tenantId, connectionId: ctx.connectionId, provider: PROVIDER, externalType: 'issue', externalId: m.id, entityType: 'task', entityId: task.id, ...this.issueLinkFields(ctx, m) }],
      skipDuplicates: true,
    });
    return task;
  }

  /** Jira is the source of truth for title, status, priority and due date. Returns true when the task changed. */
  private async updateTask(tx: Tx, ctx: RunCtx, t: TaskLite, m: MappedJiraIssue): Promise<boolean> {
    const data: Prisma.TaskUncheckedUpdateInput = {};
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (t.title !== m.title) {
      data.title = m.title;
      changes.title = { from: t.title, to: m.title };
    }
    if (m.priority && t.priority !== m.priority) {
      data.priority = m.priority;
      changes.priority = { from: t.priority, to: m.priority };
    }
    if (m.dueDate !== undefined && dateOnly(t.dueDate) !== m.dueDate) {
      data.dueDate = m.dueDate ? toDate(m.dueDate) : null;
      changes.dueDate = { from: dateOnly(t.dueDate), to: m.dueDate };
    }
    // Only move the task when the Jira category differs, so finer Elqyra states (e.g. CODE_REVIEW) survive.
    const statusChanged = statusCategoryOf(t.status) !== m.statusCategory;
    if (statusChanged) {
      data.status = m.status;
      data.completedAt = m.status === 'DONE' ? (m.resolvedAt ?? new Date()) : null;
      data.position = await this.nextPosition(tx, ctx, m.status);
    }
    if (!t.parentId && !t.epicId) {
      const rel = this.relation(ctx, m, t.id);
      if (rel.parentId) data.parentId = rel.parentId;
      if (rel.epicId) data.epicId = rel.epicId;
    }
    if (!Object.keys(data).length) return false;
    const updated = await tx.task.update({ where: { id: t.id }, data, select: taskLiteSelect });
    ctx.issueTask.set(m.id, updated);
    if (statusChanged) {
      await tx.taskActivity.create({
        data: { tenantId: ctx.tenantId, taskId: t.id, actorId: ctx.actorId, type: 'STATUS_CHANGED', data: { from: t.status, to: m.status, source: 'jira', jiraKey: m.key } },
      });
    }
    if (Object.keys(changes).length) {
      await tx.taskActivity.create({
        data: { tenantId: ctx.tenantId, taskId: t.id, actorId: ctx.actorId, type: 'UPDATED', data: { changes, source: 'jira', jiraKey: m.key } as Prisma.InputJsonObject },
      });
    }
    return true;
  }

  /** Jira parent → Elqyra epic (parent is an Epic) or parent task (sub-tasks), within the same project only. */
  private relation(ctx: RunCtx, m: MappedJiraIssue, selfId: string | null): { parentId: string | null; epicId: string | null } {
    const parent = m.parent ? ctx.issueTask.get(m.parent.id) : undefined;
    if (!parent || parent.deletedAt || parent.id === selfId || m.type === 'EPIC') return { parentId: null, epicId: null };
    return parent.type === 'EPIC' ? { parentId: null, epicId: parent.id } : { parentId: parent.id, epicId: null };
  }

  private issueLinkFields(ctx: RunCtx, m: MappedJiraIssue) {
    return {
      url: `${ctx.site}/browse/${encodeURIComponent(m.key)}`,
      title: m.title,
      state: m.statusName,
      occurredAt: m.createdAt,
      data: { key: m.key, status: m.statusName, statusCategory: m.statusCategory, issueType: m.issueTypeName, siteUrl: ctx.site },
    };
  }

  private async nextPosition(tx: Tx, ctx: RunCtx, status: TaskStatus): Promise<number> {
    let current = ctx.positions.get(status);
    if (current === undefined) {
      const agg = await tx.task.aggregate({ where: { tenantId: ctx.tenantId, projectId: ctx.project.id, status, deletedAt: null }, _max: { position: true } });
      current = agg._max.position ?? 0;
    }
    current += POSITION_STEP;
    ctx.positions.set(status, current);
    return current;
  }

  /** Jira assignee → active Elqyra member with the same email (only when Jira exposes the email). */
  private async assigneeFor(tx: Tx, ctx: RunCtx, email: string | null): Promise<string | null> {
    if (!email) return null;
    if (ctx.assignees.has(email)) return ctx.assignees.get(email) ?? null;
    const member = await tx.membership.findFirst({
      where: { tenantId: ctx.tenantId, status: 'ACTIVE', user: { email: { equals: email, mode: 'insensitive' } }, role: { key: { not: 'client' } } },
      select: { id: true },
    });
    ctx.assignees.set(email, member?.id ?? null);
    return member?.id ?? null;
  }

  /** Elqyra project code from the Jira key when free (`WEB`), otherwise de-duplicated (`WEB2`); undefined → derived from the name. */
  private async codeFor(tx: Tx, tenantId: string, jiraKey: string): Promise<string | undefined> {
    const base = jiraKey.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!PROJECT_CODE_REGEX.test(base)) return undefined;
    const taken = await tx.project.findMany({ where: { tenantId, code: { startsWith: base.slice(0, 8) } }, select: { code: true } });
    return dedupeProjectCode(base, taken.map((t) => t.code));
  }

  /** Jira project links for `site` whose Elqyra project still exists. */
  private async liveProjectLinks(tx: Tx, tenantId: string, site: string | null) {
    const links = await tx.externalLink.findMany({
      where: { tenantId, provider: PROVIDER, externalType: 'project', entityType: 'project' },
      orderBy: { createdAt: 'asc' },
    });
    const forSite = site ? links.filter((l) => jsonStr(l.data, 'siteUrl') === site) : links;
    if (!forSite.length) return [];
    const projects = await tx.project.findMany({ where: { tenantId, id: { in: forSite.map((l) => l.entityId) }, deletedAt: null }, select: { id: true, code: true, name: true } });
    const byId = new Map(projects.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const out: { jiraProjectId: string; key: string; name: string; url: string | null; project: ProjectRefDto; syncedAt: Date | null; incomplete: boolean }[] = [];
    for (const l of forSite) {
      const project = byId.get(l.entityId);
      if (!project || seen.has(l.externalId)) continue;
      seen.add(l.externalId);
      out.push({
        jiraProjectId: l.externalId,
        key: jsonStr(l.data, 'key') ?? l.externalId,
        name: jsonStr(l.data, 'name') ?? jsonStr(l.data, 'key') ?? l.externalId,
        url: l.url,
        project,
        syncedAt: parseIso(jsonStr(l.data, 'syncedAt')),
        incomplete: !!jsonStr(l.data, 'resumeFrom'),
      });
    }
    return out;
  }

  /** Records provider failures on the connection (lastError + integration.error) and maps them for the client. */
  private async providerFailure(connection: IntegrationConnection, err: unknown, hints: ProviderErrorHints = {}): Promise<unknown> {
    if (!(err instanceof ProviderHttpError)) return err;
    const clientErr = toClientError(err, { unauthorized: TOKEN_REJECTED, ...hints });
    await this.store.recordError(connection, err.status === 401 ? TOKEN_REJECTED : errorText(clientErr));
    return clientErr;
  }
}
