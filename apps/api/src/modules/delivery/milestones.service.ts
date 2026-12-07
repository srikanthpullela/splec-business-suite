import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CreateMilestoneInput, MilestoneDto, MilestoneListQuery, UpdateMilestoneInput } from '@splec/shared';
import { pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money, toDate } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { DeliveryAccess, todayUtc } from './delivery-access';
import { milestoneInclude, toMilestoneDto, type MilestoneRow } from './mappers';

const auditView = (m: Prisma.MilestoneGetPayload<object>) => ({
  name: m.name,
  description: m.description,
  dueDate: dateOnly(m.dueDate),
  status: m.status,
  amount: money(m.amount),
  position: m.position,
});

@Injectable()
export class MilestonesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly access: DeliveryAccess,
  ) {}

  listForProject(projectId: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.access.visibleProject(tx, auth, projectId);
      const rows = await tx.milestone.findMany({
        where: { tenantId: auth.tenantId!, projectId },
        include: milestoneInclude,
        orderBy: [{ position: 'asc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      });
      return this.toDtos(tx, auth, rows);
    });
  }

  list(q: MilestoneListQuery) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const today = todayUtc();
      const and: Prisma.MilestoneWhereInput[] = [{ tenantId: auth.tenantId!, project: this.access.projectWhere(auth) }];
      if (q.projectId) and.push({ projectId: q.projectId });
      if (q.status?.length) and.push({ status: { in: q.status } });
      if (q.dueBefore) and.push({ dueDate: { lte: toDate(q.dueBefore)! } });
      if (q.overdue === true) and.push({ status: { not: 'COMPLETED' }, dueDate: { lt: today } });
      if (q.q) and.push({ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { project: { name: { contains: q.q, mode: 'insensitive' } } }] });
      const where: Prisma.MilestoneWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.milestone.findMany({ where, include: milestoneInclude, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { position: 'asc' }, { id: 'asc' }], ...pageArgs(q) }),
        tx.milestone.count({ where }),
      ]);
      return paginated(await this.toDtos(tx, auth, rows), total, q);
    });
  }

  create(projectId: string, input: CreateMilestoneInput) {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, projectId);
      this.access.assertCanManage(auth, project, 'milestones.manage');
      const last = await tx.milestone.aggregate({ where: { tenantId, projectId }, _max: { position: true } });
      const m = await tx.milestone.create({
        data: {
          tenantId,
          projectId,
          name: input.name,
          description: input.description ?? null,
          dueDate: toDate(input.dueDate),
          status: input.status,
          completedAt: input.status === 'COMPLETED' ? new Date() : null,
          amount: input.amount ?? null,
          position: input.position ?? (last._max.position ?? -1) + 1,
        },
        include: milestoneInclude,
      });
      await this.audit.record(tx, { action: 'milestone.created', entityType: 'milestone', entityId: m.id, summary: `Created milestone "${m.name}" on ${project.code}` });
      if (m.status === 'COMPLETED') await this.publishCompleted(tx, auth, m);
      return (await this.toDtos(tx, auth, [m]))[0]!;
    });
  }

  update(id: string, input: UpdateMilestoneInput) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const before = await this.visible(tx, auth, id);
      this.access.assertCanManage(auth, before.project, 'milestones.manage');
      const statusChanged = input.status !== undefined && input.status !== before.status;
      const after = await tx.milestone.update({
        where: { id },
        data: {
          name: input.name,
          description: input.description,
          dueDate: toDate(input.dueDate),
          status: input.status,
          amount: input.amount,
          position: input.position,
          ...(statusChanged ? { completedAt: input.status === 'COMPLETED' ? new Date() : null } : {}),
        },
        include: milestoneInclude,
      });
      const changes = AuditService.diff(auditView(before), auditView(after));
      if (Object.keys(changes).length) {
        await this.audit.record(tx, { action: 'milestone.updated', entityType: 'milestone', entityId: id, summary: `Updated milestone "${after.name}"`, changes: changes as Prisma.InputJsonValue });
      }
      if (statusChanged && after.status === 'COMPLETED') await this.publishCompleted(tx, auth, after);
      return (await this.toDtos(tx, auth, [after]))[0]!;
    });
  }

  remove(id: string) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const m = await this.visible(tx, auth, id);
      this.access.assertCanManage(auth, m.project, 'milestones.manage');
      await tx.milestone.delete({ where: { id } });
      await this.audit.record(tx, { action: 'milestone.deleted', entityType: 'milestone', entityId: id, summary: `Deleted milestone "${m.name}" from ${m.project.code}` });
    });
  }

  private async visible(tx: Tx, auth: AuthContext, id: string) {
    const m = await tx.milestone.findFirst({
      where: { id, tenantId: auth.tenantId!, project: this.access.projectWhere(auth) },
      include: { project: { select: { id: true, code: true, name: true, managerId: true, members: { where: { membershipId: auth.membershipId! }, select: { role: true } } } } },
    });
    return assertFound(m, 'Milestone');
  }

  private async publishCompleted(tx: Tx, auth: AuthContext, m: MilestoneRow) {
    await this.events.publish(tx, 'milestone.completed', {
      milestoneId: m.id,
      name: m.name,
      projectId: m.projectId,
      projectCode: m.project.code,
      projectName: m.project.name,
      amount: money(m.amount),
      actorMembershipId: auth.membershipId,
    });
  }

  private async toDtos(tx: Tx, auth: AuthContext, rows: MilestoneRow[]): Promise<MilestoneDto[]> {
    if (!rows.length) return [];
    const counts = await tx.task.groupBy({
      by: ['milestoneId', 'status'],
      where: { tenantId: auth.tenantId!, deletedAt: null, milestoneId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    const today = todayUtc();
    return rows.map((r) => {
      const mine = counts.filter((c) => c.milestoneId === r.id);
      return toMilestoneDto(r, { total: mine.reduce((s, c) => s + c._count._all, 0), done: mine.find((c) => c.status === 'DONE')?._count._all ?? 0 }, today);
    });
  }
}
