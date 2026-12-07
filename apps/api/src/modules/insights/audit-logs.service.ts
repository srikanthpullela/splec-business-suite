import { Injectable } from '@nestjs/common';
import type { AuditLog, Prisma } from '@prisma/client';
import type { AuditLogDto, AuditLogFiltersDto, AuditLogQuery, Paginated } from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { pageArgs, paginated } from '../../common/pagination';
import { addDays, zonedStartOfDay } from './insights.helpers';

export function toAuditLogDto(l: AuditLog): AuditLogDto {
  return {
    id: l.id,
    actorUserId: l.actorUserId,
    actorName: l.actorName,
    action: l.action,
    entityType: l.entityType,
    entityId: l.entityId,
    summary: l.summary,
    changes: l.changes ?? null,
    ip: l.ip,
    userAgent: l.userAgent,
    requestId: l.requestId,
    createdAt: l.createdAt.toISOString(),
  };
}

@Injectable()
export class AuditLogsService {
  constructor(private readonly db: Db) {}

  list(q: AuditLogQuery): Promise<Paginated<AuditLogDto>> {
    const auth = requireAuth();
    const and: Prisma.AuditLogWhereInput[] = [{ tenantId: auth.tenantId! }];
    if (q.q) {
      and.push({
        OR: [
          { summary: { contains: q.q, mode: 'insensitive' } },
          { action: { contains: q.q, mode: 'insensitive' } },
          { actorName: { contains: q.q, mode: 'insensitive' } },
          { entityId: q.q },
        ],
      });
    }
    if (q.entityType) and.push({ entityType: q.entityType });
    if (q.action) and.push({ action: q.action });
    if (q.actorUserId) and.push({ actorUserId: q.actorUserId });
    return this.db.tenant(async (tx) => {
      if (q.from || q.to) {
        // Calendar days in the company's timezone; `to` is inclusive.
        const profile = await tx.companyProfile.findFirst({ where: { tenantId: auth.tenantId! }, select: { timezone: true } });
        const tz = profile?.timezone || 'Asia/Kolkata';
        if (q.from) and.push({ createdAt: { gte: zonedStartOfDay(q.from, tz) } });
        if (q.to) and.push({ createdAt: { lt: zonedStartOfDay(addDays(q.to, 1), tz) } });
      }
      const where: Prisma.AuditLogWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.auditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
        tx.auditLog.count({ where }),
      ]);
      return paginated(rows.map(toAuditLogDto), total, q);
    });
  }

  filters(): Promise<AuditLogFiltersDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const [types, actions, actors] = await Promise.all([
        tx.auditLog.groupBy({ by: ['entityType'], where: { tenantId }, orderBy: { entityType: 'asc' } }),
        tx.auditLog.groupBy({ by: ['action'], where: { tenantId }, orderBy: { action: 'asc' } }),
        tx.auditLog.groupBy({ by: ['actorUserId', 'actorName'], where: { tenantId, actorUserId: { not: null } }, orderBy: { actorName: 'asc' }, take: 200 }),
      ]);
      const seen = new Set<string>();
      return {
        entityTypes: types.map((t) => t.entityType),
        actions: actions.map((a) => a.action),
        actors: actors
          .filter((a) => a.actorUserId && !seen.has(a.actorUserId) && seen.add(a.actorUserId))
          .map((a) => ({ userId: a.actorUserId!, name: a.actorName ?? 'Unknown' })),
      };
    });
  }
}
