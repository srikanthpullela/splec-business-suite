import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ACTIVE_PROJECT_STATUSES,
  OPEN_TASK_STATUSES,
  PROJECT_SORT_FIELDS,
  PROJECT_STATUSES,
  type CreateProjectInput,
  type ProjectDetailDto,
  type ProjectDto,
  type ProjectHealthDto,
  type ProjectListQuery,
  type ProjectMemberDto,
  type ProjectMemberInput,
  type ProjectStatus,
  type ProjectSummaryDto,
  type UpdateProjectInput,
  type UpdateProjectMemberInput,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money, toDate } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { DeliveryAccess, badRef, todayUtc } from './delivery-access';
import { dedupeProjectCode, suggestProjectCode } from './project-code';
import { ProjectHealthService, type ProjectMetrics } from './project-health.service';

const projectInclude = (membershipId: string) =>
  ({
    client: { select: { id: true, name: true } },
    manager: { include: memberInclude },
    members: { where: { membershipId }, select: { role: true } },
    _count: { select: { members: true } },
  }) satisfies Prisma.ProjectInclude;

type ProjectRow = Prisma.ProjectGetPayload<{ include: ReturnType<typeof projectInclude> }>;

/** Normalised, comparable view of a project used for audit diffs. */
function auditView(p: Prisma.ProjectGetPayload<object>) {
  return {
    name: p.name,
    code: p.code,
    description: p.description,
    category: p.category,
    clientId: p.clientId,
    managerId: p.managerId,
    status: p.status,
    priority: p.priority,
    startDate: dateOnly(p.startDate),
    dueDate: dateOnly(p.dueDate),
    contractValue: money(p.contractValue),
    budget: money(p.budget),
    currency: p.currency,
    billingType: p.billingType,
    tags: p.tags,
    clientPortalVisible: p.clientPortalVisible,
  };
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly access: DeliveryAccess,
    private readonly healthService: ProjectHealthService,
  ) {}

  // ─────────────────────────── Queries ───────────────────────────

  list(q: ProjectListQuery) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const me = auth.membershipId!;
      const and: Prisma.ProjectWhereInput[] = [this.access.projectWhere(auth)];
      if (q.q) and.push({ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }, { client: { name: { contains: q.q, mode: 'insensitive' } } }] });
      if (q.status?.length) and.push({ status: { in: q.status } });
      if (q.clientId) and.push({ clientId: q.clientId });
      if (q.managerId) and.push({ managerId: q.managerId === 'me' ? me : q.managerId });
      if (q.memberId) {
        const id = q.memberId === 'me' ? me : q.memberId;
        and.push({ OR: [{ managerId: id }, { members: { some: { membershipId: id } } }] });
      }
      const where: Prisma.ProjectWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.project.findMany({
          where,
          include: projectInclude(me),
          orderBy: [orderBy(q.sort, PROJECT_SORT_FIELDS, { updatedAt: 'desc' }), { id: 'asc' }],
          ...pageArgs(q),
        }),
        tx.project.count({ where }),
      ]);
      const metrics = await this.healthService.metrics(tx, auth.tenantId!, rows);
      return paginated(rows.map((r) => this.toDto(auth, r, metrics.get(r.id)!)), total, q);
    });
  }

  summary(): Promise<ProjectSummaryDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const scope = this.access.projectWhere(auth);
      const [groups, overdue] = await Promise.all([
        tx.project.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
        tx.project.count({ where: { AND: [scope, { status: { in: ACTIVE_PROJECT_STATUSES.concat('ON_HOLD') }, dueDate: { lt: todayUtc() } }] } }),
      ]);
      const byStatus = Object.fromEntries(PROJECT_STATUSES.map((s) => [s, 0])) as Record<ProjectStatus, number>;
      for (const g of groups) byStatus[g.status] = g._count._all;
      return {
        total: groups.reduce((s, g) => s + g._count._all, 0),
        active: ACTIVE_PROJECT_STATUSES.reduce((s, st) => s + byStatus[st], 0),
        overdue,
        byStatus,
      };
    });
  }

  get(id: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.access.visibleProject(tx, auth, id);
      return this.detail(tx, auth, id);
    });
  }

  health(id: string): Promise<ProjectHealthDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, id);
      const metrics = await this.healthService.metrics(tx, auth.tenantId!, [project]);
      return metrics.get(id)!.health;
    });
  }

  // ─────────────────────────── Commands ───────────────────────────

  create(input: CreateProjectInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.assertWithinPlanLimit(tx, tenantId);
      if (input.clientId) await this.assertClient(tx, tenantId, input.clientId);
      const managerId = input.managerId ?? auth.membershipId!;
      await this.access.activeMember(tx, tenantId, managerId, 'Project manager');
      const extraMembers = new Map<string, ProjectMemberInput>();
      for (const m of input.members ?? []) {
        if (m.membershipId === managerId) continue;
        await this.access.activeMember(tx, tenantId, m.membershipId);
        extraMembers.set(m.membershipId, m);
      }

      let code: string;
      if (input.code) {
        if (await tx.project.findFirst({ where: { tenantId, code: input.code }, select: { id: true } })) throw conflict(`Project code ${input.code} is already in use`, 'CODE_TAKEN');
        code = input.code;
      } else {
        const base = suggestProjectCode(input.name);
        const taken = await tx.project.findMany({ where: { tenantId, code: { startsWith: base.slice(0, 8) } }, select: { code: true } });
        code = dedupeProjectCode(base, taken.map((t) => t.code));
      }
      const profile = await tx.companyProfile.findUnique({ where: { tenantId }, select: { currency: true } });

      const project = await tx.project.create({
        data: {
          tenantId,
          code,
          name: input.name,
          description: input.description ?? null,
          category: input.category ?? null,
          clientId: input.clientId ?? null,
          managerId,
          status: input.status,
          priority: input.priority,
          startDate: toDate(input.startDate),
          dueDate: toDate(input.dueDate),
          completedAt: input.status === 'COMPLETED' ? new Date() : null,
          contractValue: input.contractValue ?? null,
          budget: input.budget ?? null,
          currency: input.currency ?? profile?.currency ?? 'INR',
          billingType: input.billingType,
          tags: input.tags,
          clientPortalVisible: input.clientPortalVisible,
          createdById: auth.userId,
        },
      });
      await tx.projectMember.createMany({
        data: [
          { tenantId, projectId: project.id, membershipId: managerId, role: 'MANAGER' as const },
          ...[...extraMembers.values()].map((m) => ({ tenantId, projectId: project.id, membershipId: m.membershipId, role: m.role, allocationPercent: m.allocationPercent ?? null })),
        ],
        skipDuplicates: true,
      });
      await this.audit.record(tx, { action: 'project.created', entityType: 'project', entityId: project.id, summary: `Created project ${project.code} · ${project.name}` });
      await this.events.publish(tx, 'project.created', {
        projectId: project.id,
        code: project.code,
        name: project.name,
        clientId: project.clientId,
        managerMembershipId: managerId,
        actorMembershipId: auth.membershipId,
      });
      return this.detail(tx, auth, project.id);
    });
  }

  update(id: string, input: UpdateProjectInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = await this.access.visibleProject(tx, auth, id);
      this.access.assertCanManage(auth, before);
      if (input.clientId) await this.assertClient(tx, tenantId, input.clientId);
      if (input.managerId && input.managerId !== before.managerId) await this.access.activeMember(tx, tenantId, input.managerId, 'Project manager');
      if (input.code && input.code !== before.code) {
        if (await tx.project.findFirst({ where: { tenantId, code: input.code, id: { not: id } }, select: { id: true } })) throw conflict(`Project code ${input.code} is already in use`, 'CODE_TAKEN');
      }
      const start = input.startDate !== undefined ? input.startDate : dateOnly(before.startDate);
      const due = input.dueDate !== undefined ? input.dueDate : dateOnly(before.dueDate);
      if (start && due && start.slice(0, 10) > due.slice(0, 10)) throw new BadRequestException({ message: 'Due date must be on or after the start date', code: 'VALIDATION_ERROR' });

      const data: Prisma.ProjectUncheckedUpdateInput = {
        name: input.name,
        code: input.code,
        description: input.description,
        category: input.category,
        clientId: input.clientId,
        managerId: input.managerId,
        status: input.status,
        priority: input.priority,
        startDate: toDate(input.startDate),
        dueDate: toDate(input.dueDate),
        contractValue: input.contractValue,
        budget: input.budget,
        currency: input.currency,
        billingType: input.billingType,
        tags: input.tags,
        clientPortalVisible: input.clientPortalVisible,
      };
      const statusChanged = input.status !== undefined && input.status !== before.status;
      if (statusChanged) data.completedAt = input.status === 'COMPLETED' ? new Date() : null;

      const after = await tx.project.update({ where: { id }, data });
      if (input.managerId && input.managerId !== before.managerId) {
        await tx.projectMember.upsert({
          where: { projectId_membershipId: { projectId: id, membershipId: input.managerId } },
          create: { tenantId, projectId: id, membershipId: input.managerId, role: 'MANAGER' },
          update: { role: 'MANAGER' },
        });
      }
      const changes = AuditService.diff(auditView(before), auditView(after));
      if (Object.keys(changes).length) {
        const actor = { actorMembershipId: auth.membershipId };
        await this.audit.record(tx, { action: 'project.updated', entityType: 'project', entityId: id, summary: `Updated project ${after.code}`, changes: changes as Prisma.InputJsonValue });
        await this.events.publish(tx, 'project.updated', { projectId: id, code: after.code, name: after.name, changedFields: Object.keys(changes), ...actor });
        if (statusChanged) {
          await this.events.publish(tx, 'project.status_changed', { projectId: id, code: after.code, name: after.name, from: before.status, to: after.status, ...actor });
          if (after.status === 'COMPLETED') {
            await this.events.publish(tx, 'project.completed', { projectId: id, code: after.code, name: after.name, managerMembershipId: after.managerId, ...actor });
          }
        }
      }
      return this.detail(tx, auth, id);
    });
  }

  remove(id: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, id);
      await tx.project.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(tx, { action: 'project.deleted', entityType: 'project', entityId: id, summary: `Deleted project ${project.code} · ${project.name}` });
    });
  }

  // ─────────────────────────── Members ───────────────────────────

  listMembers(projectId: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.access.visibleProject(tx, auth, projectId);
      return this.members(tx, auth.tenantId!, projectId);
    });
  }

  addMember(projectId: string, input: ProjectMemberInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, projectId);
      this.access.assertCanManage(auth, project);
      await this.access.activeMember(tx, tenantId, input.membershipId);
      if (await tx.projectMember.findUnique({ where: { projectId_membershipId: { projectId, membershipId: input.membershipId } } })) {
        throw conflict('This person is already on the project team', 'ALREADY_MEMBER');
      }
      await tx.projectMember.create({ data: { tenantId, projectId, membershipId: input.membershipId, role: input.role, allocationPercent: input.allocationPercent ?? null } });
      await this.audit.record(tx, { action: 'project.member_added', entityType: 'project', entityId: projectId, summary: `Added a ${input.role.toLowerCase()} to ${project.code}`, changes: { membershipId: input.membershipId, role: input.role } });
      return this.members(tx, tenantId, projectId);
    });
  }

  updateMember(projectId: string, membershipId: string, input: UpdateProjectMemberInput) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, projectId);
      this.access.assertCanManage(auth, project);
      const member = assertFound(await tx.projectMember.findFirst({ where: { tenantId: auth.tenantId!, projectId, membershipId } }), 'Project member');
      if (membershipId === project.managerId && input.role && input.role !== 'MANAGER') {
        throw new BadRequestException({ message: 'Assign a different project manager before changing this role', code: 'MANAGER_ROLE_LOCKED' });
      }
      await tx.projectMember.update({ where: { id: member.id }, data: { role: input.role, allocationPercent: input.allocationPercent } });
      await this.audit.record(tx, {
        action: 'project.member_updated',
        entityType: 'project',
        entityId: projectId,
        summary: `Changed a team member on ${project.code}`,
        changes: AuditService.diff({ role: member.role, allocationPercent: member.allocationPercent }, input) as Prisma.InputJsonValue,
      });
      return this.members(tx, auth.tenantId!, projectId);
    });
  }

  removeMember(projectId: string, membershipId: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, projectId);
      this.access.assertCanManage(auth, project);
      if (membershipId === project.managerId) {
        throw new BadRequestException({ message: 'The project manager cannot be removed. Assign a different manager first.', code: 'MANAGER_REQUIRED' });
      }
      const member = assertFound(await tx.projectMember.findFirst({ where: { tenantId: auth.tenantId!, projectId, membershipId } }), 'Project member');
      await tx.projectMember.delete({ where: { id: member.id } });
      await this.audit.record(tx, { action: 'project.member_removed', entityType: 'project', entityId: projectId, summary: `Removed a team member from ${project.code}`, changes: { membershipId } });
    });
  }

  // ─────────────────────────── Helpers ───────────────────────────

  /** SaaS plan limit: `plan.limits.projects` active (non-cancelled, non-deleted) projects; null = unlimited. */
  private async assertWithinPlanLimit(tx: Tx, tenantId: string) {
    const sub = await tx.subscription.findFirst({ where: { tenantId }, select: { plan: { select: { limits: true } } } });
    const limit = (sub?.plan.limits as { projects?: number | null } | null)?.projects;
    if (typeof limit !== 'number') return;
    const count = await tx.project.count({ where: { tenantId, deletedAt: null, status: { not: 'CANCELLED' } } });
    if (count >= limit) {
      throw new ForbiddenException({ message: `Your plan allows ${limit} active projects. Upgrade your plan or archive a project.`, code: 'PLAN_LIMIT' });
    }
  }

  private async assertClient(tx: Tx, tenantId: string, clientId: string) {
    const client = await tx.client.findFirst({ where: { id: clientId, tenantId, deletedAt: null }, select: { id: true } });
    if (!client) throw badRef('Client not found', 'INVALID_CLIENT');
  }

  private async members(tx: Tx, tenantId: string, projectId: string): Promise<ProjectMemberDto[]> {
    const [rows, load] = await Promise.all([
      tx.projectMember.findMany({ where: { tenantId, projectId }, include: { membership: { include: memberInclude } }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] }),
      tx.task.groupBy({ by: ['assigneeId'], where: { tenantId, projectId, deletedAt: null, status: { in: OPEN_TASK_STATUSES }, assigneeId: { not: null } }, _count: { _all: true } }),
    ]);
    return rows.map((r) => ({
      id: r.id,
      membershipId: r.membershipId,
      role: r.role,
      allocationPercent: r.allocationPercent,
      member: toMemberRef(r.membership)!,
      openTaskCount: load.find((l) => l.assigneeId === r.membershipId)?._count._all ?? 0,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async detail(tx: Tx, auth: AuthContext, id: string): Promise<ProjectDetailDto> {
    const row = await tx.project.findFirst({ where: { id, tenantId: auth.tenantId!, deletedAt: null }, include: projectInclude(auth.membershipId!) });
    if (!row) throw notFound('Project');
    const metrics = (await this.healthService.metrics(tx, auth.tenantId!, [row])).get(id)!;
    const members = await this.members(tx, auth.tenantId!, id);
    return {
      ...this.toDto(auth, row, metrics),
      health: metrics.health,
      members,
      spent: money(metrics.spent)!,
      milestoneCounts: metrics.milestoneCounts,
    };
  }

  private toDto(auth: AuthContext, p: ProjectRow, m: ProjectMetrics): ProjectDto {
    const myRole = p.managerId === auth.membershipId ? 'MANAGER' : (p.members[0]?.role ?? null);
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      description: p.description,
      category: p.category,
      status: p.status,
      priority: p.priority,
      billingType: p.billingType,
      startDate: dateOnly(p.startDate),
      dueDate: dateOnly(p.dueDate),
      completedAt: p.completedAt?.toISOString() ?? null,
      contractValue: money(p.contractValue),
      budget: money(p.budget),
      currency: p.currency,
      tags: p.tags,
      clientPortalVisible: p.clientPortalVisible,
      client: p.client,
      manager: toMemberRef(p.manager),
      memberCount: p._count.members,
      taskCounts: m.taskCounts,
      progress: m.progress,
      health: { score: m.health.score, status: m.health.status },
      myRole,
      canManage: this.access.canManage(auth, { managerId: p.managerId, members: myRole ? [{ role: myRole }] : [] }),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }
}
