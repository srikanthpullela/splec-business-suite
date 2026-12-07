import { Injectable } from '@nestjs/common';
import type { ExternalLink } from '@prisma/client';
import type { CiRunDto, CommitLinkDto, ExternalLinkBaseDto, JiraIssueLinkDto, PullRequestLinkDto, PullRequestState, TaskDevLinksDto } from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { assertFound } from '../../core/errors/app-errors';
import { DeliveryAccess } from '../delivery/delivery-access';
import { jsonNum, jsonObj, jsonStr } from './connection-store';

const PR_STATES = new Set<PullRequestState>(['open', 'closed', 'merged']);

function base(l: ExternalLink): ExternalLinkBaseDto {
  return {
    id: l.id,
    provider: l.provider,
    externalId: l.externalId,
    url: l.url,
    title: l.title,
    state: l.state,
    occurredAt: l.occurredAt?.toISOString() ?? null,
    updatedAt: l.updatedAt.toISOString(),
  };
}

export function toCommitDto(l: ExternalLink): CommitLinkDto {
  return {
    ...base(l),
    sha: l.externalId,
    shortSha: l.externalId.slice(0, 7),
    message: jsonStr(l.data, 'message') ?? l.title ?? '',
    author: jsonStr(l.data, 'author') ?? jsonStr(l.data, 'authorLogin'),
    branch: jsonStr(l.data, 'branch'),
    repo: jsonStr(l.data, 'repo'),
  };
}

export function toPullRequestDto(l: ExternalLink): PullRequestLinkDto {
  const state = (l.state ?? 'open') as PullRequestState;
  return {
    ...base(l),
    number: jsonNum(l.data, 'number'),
    repo: jsonStr(l.data, 'repo'),
    prState: PR_STATES.has(state) ? state : 'open',
    draft: jsonObj(l.data).draft === true,
    branch: jsonStr(l.data, 'branch'),
    author: jsonStr(l.data, 'author'),
  };
}

export function toJiraIssueDto(l: ExternalLink): JiraIssueLinkDto {
  return {
    ...base(l),
    key: jsonStr(l.data, 'key') ?? l.externalId,
    status: jsonStr(l.data, 'status') ?? l.state,
    statusCategory: jsonStr(l.data, 'statusCategory'),
    issueType: jsonStr(l.data, 'issueType'),
  };
}

export function toCiRunDto(l: ExternalLink): CiRunDto {
  return {
    ...base(l),
    workflow: jsonStr(l.data, 'workflow'),
    runNumber: jsonNum(l.data, 'runNumber'),
    status: jsonStr(l.data, 'status'),
    conclusion: jsonStr(l.data, 'conclusion'),
    branch: jsonStr(l.data, 'branch'),
    sha: jsonStr(l.data, 'sha'),
    event: jsonStr(l.data, 'event'),
    actor: jsonStr(l.data, 'actor'),
    repo: jsonStr(l.data, 'repo'),
  };
}

/** Read side of the development integrations: what is linked to a task, and a project's recent CI runs. */
@Injectable()
export class DevLinksService {
  constructor(
    private readonly db: Db,
    private readonly access: DeliveryAccess,
  ) {}

  taskLinks(taskId: string): Promise<TaskDevLinksDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      assertFound(await tx.task.findFirst({ where: { AND: [{ id: taskId }, this.access.taskWhere(auth)] }, select: { id: true } }), 'Task');
      const [links, connections] = await Promise.all([
        tx.externalLink.findMany({
          where: { tenantId, entityType: 'task', entityId: taskId, OR: [{ provider: 'github', externalType: { in: ['commit', 'pull_request'] } }, { provider: 'jira', externalType: 'issue' }] },
          orderBy: [{ occurredAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
          take: 300,
        }),
        tx.integrationConnection.findMany({ where: { tenantId, provider: { in: ['github', 'jira'] }, status: { not: 'DISCONNECTED' } }, select: { provider: true } }),
      ]);
      return {
        taskId,
        commits: links.filter((l) => l.provider === 'github' && l.externalType === 'commit').slice(0, 100).map(toCommitDto),
        pullRequests: links.filter((l) => l.provider === 'github' && l.externalType === 'pull_request').map(toPullRequestDto),
        jiraIssues: links.filter((l) => l.provider === 'jira').map(toJiraIssueDto),
        connected: { github: connections.some((c) => c.provider === 'github'), jira: connections.some((c) => c.provider === 'jira') },
      };
    });
  }

  ciRuns(projectId: string, limit: number): Promise<CiRunDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.access.visibleProject(tx, auth, projectId);
      const rows = await tx.externalLink.findMany({
        where: { tenantId: auth.tenantId!, provider: 'github', externalType: 'workflow_run', entityType: 'project', entityId: projectId },
        orderBy: [{ occurredAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
        take: limit,
      });
      return rows.map(toCiRunDto);
    });
  }
}
