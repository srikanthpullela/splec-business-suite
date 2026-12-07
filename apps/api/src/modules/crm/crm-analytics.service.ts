import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CrmAnalyticsDto, LeadSource } from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { memberInclude, toMemberRef } from '../../common/members';
import { money } from '../../common/serialize';
import { leadInclude, toLeadDto } from './crm.mappers';
import { conversionRate, lastMonthKeys, monthKey } from './crm.utils';
import { PipelineService } from './pipeline.service';

const DEFAULT_TIMEZONE = 'Asia/Kolkata';

@Injectable()
export class CrmAnalyticsService {
  constructor(
    private readonly db: Db,
    private readonly pipeline: PipelineService,
  ) {}

  get(): Promise<CrmAnalyticsDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const now = new Date();
      const profile = await tx.companyProfile.findFirst({ where: { tenantId }, select: { timezone: true } });
      const timeZone = isValidTimeZone(profile?.timezone) ? profile!.timezone : DEFAULT_TIMEZONE;
      const live: Prisma.LeadWhereInput = { tenantId, deletedAt: null };

      const stages = await this.pipeline.listInTx(tx, tenantId);
      const typeOf = new Map(stages.map((s) => [s.id, s.type]));
      let open = 0;
      let won = 0;
      let lost = 0;
      let pipelineValue = new Prisma.Decimal(0);
      for (const s of stages) {
        if (s.type === 'OPEN') {
          open += s.leadCount;
          pipelineValue = pipelineValue.plus(s.totalValue);
        } else if (s.type === 'WON') won += s.leadCount;
        else lost += s.leadCount;
      }

      // Lead source analytics: total per source and how many were won.
      const sourceGroups = await tx.lead.groupBy({ by: ['source', 'stageId'], where: live, _count: { _all: true } });
      const bySourceMap = new Map<LeadSource, { count: number; won: number }>();
      for (const g of sourceGroups) {
        const entry = bySourceMap.get(g.source) ?? { count: 0, won: 0 };
        entry.count += g._count._all;
        if (typeOf.get(g.stageId) === 'WON') entry.won += g._count._all;
        bySourceMap.set(g.source, entry);
      }
      const bySource = [...bySourceMap.entries()].map(([source, v]) => ({ source, ...v })).sort((a, b) => b.count - a.count);

      // Won by month (last 6 months in the company's timezone). Fetch a little extra for timezone edges.
      const months = lastMonthKeys(now, timeZone, 6);
      const since = new Date(Date.UTC(Number(months[0].slice(0, 4)), Number(months[0].slice(5, 7)) - 1, 1) - 24 * 3600 * 1000);
      const wonLeads = await tx.lead.findMany({
        where: { ...live, wonAt: { gte: since }, stage: { type: 'WON' } },
        select: { wonAt: true, budget: true },
      });
      const monthMap = new Map(months.map((m) => [m, { count: 0, value: new Prisma.Decimal(0) }]));
      for (const l of wonLeads) {
        const bucket = monthMap.get(monthKey(l.wonAt!, timeZone));
        if (!bucket) continue;
        bucket.count += 1;
        if (l.budget) bucket.value = bucket.value.plus(l.budget);
      }
      const wonByMonth = months.map((m) => ({ month: m, count: monthMap.get(m)!.count, value: monthMap.get(m)!.value.toFixed(2) }));
      const thisMonth = monthMap.get(monthKey(now, timeZone))!;

      const followUps = await tx.lead.findMany({
        where: { ...live, stage: { type: 'OPEN' }, followUpAt: { not: null, lte: new Date(now.getTime() + 7 * 24 * 3600 * 1000) } },
        include: leadInclude,
        orderBy: { followUpAt: 'asc' },
        take: 10,
      });

      // Sales performance per assignee.
      const assigneeGroups = await tx.lead.groupBy({
        by: ['assignedToId', 'stageId'],
        where: live,
        _count: { _all: true },
        _sum: { budget: true },
      });
      const perAssignee = new Map<string | null, { open: number; won: number; wonValue: Prisma.Decimal }>();
      for (const g of assigneeGroups) {
        const type = typeOf.get(g.stageId);
        const entry = perAssignee.get(g.assignedToId) ?? { open: 0, won: 0, wonValue: new Prisma.Decimal(0) };
        if (type === 'OPEN') entry.open += g._count._all;
        if (type === 'WON') {
          entry.won += g._count._all;
          if (g._sum.budget) entry.wonValue = entry.wonValue.plus(g._sum.budget);
        }
        perAssignee.set(g.assignedToId, entry);
      }
      const memberIds = [...perAssignee.keys()].filter((k): k is string => Boolean(k));
      const members = memberIds.length
        ? await tx.membership.findMany({ where: { tenantId, id: { in: memberIds } }, include: memberInclude })
        : [];
      const memberMap = new Map(members.map((m) => [m.id, toMemberRef(m)]));
      const byAssignee = [...perAssignee.entries()]
        .filter(([, v]) => v.open + v.won > 0)
        .map(([id, v]) => ({ member: id ? (memberMap.get(id) ?? null) : null, open: v.open, won: v.won, wonValue: v.wonValue.toFixed(2) }))
        .sort((a, b) => b.won - a.won || new Prisma.Decimal(b.wonValue).comparedTo(a.wonValue) || b.open - a.open);

      return {
        totals: {
          open,
          won,
          lost,
          conversionRate: conversionRate(won, lost),
          pipelineValue: pipelineValue.toFixed(2),
          wonThisMonth: thisMonth.count,
          wonValueThisMonth: thisMonth.value.toFixed(2),
        },
        byStage: stages.map((s) => ({ stageId: s.id, name: s.name, type: s.type, color: s.color, count: s.leadCount, value: money(s.totalValue) ?? '0.00' })),
        bySource,
        wonByMonth,
        followUpsDue: followUps.map(toLeadDto),
        byAssignee,
      };
    });
  }
}

function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
