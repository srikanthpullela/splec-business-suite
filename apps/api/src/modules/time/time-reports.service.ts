import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  MAX_REPORT_DAYS,
  UTILIZATION_NOTE,
  countWeekdays,
  isoDateAddDays,
  isoDateDiffDays,
  zonedDayStart,
  zonedIsoDate,
  type TimeReportDto,
  type TimeReportQuery,
  type TimeReportRowDto,
  type TimeUtilizationDto,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { money } from '../../common/serialize';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { forbidden, notFound } from '../../core/errors/app-errors';
import { badRequest } from './time-entries.service';
import { TimeAccess } from './time-access';
import { aggregateReport, utilization, type MemberRates, type ReportGroup } from './time.utils';

interface RawGroup {
  membershipId: string;
  projectId: string | null;
  taskId: string | null;
  isBillable: boolean;
  day: string;
  minutes: number;
}

const pluralPeople = (n: number) => (n === 1 ? '1 person has' : `${n} people have`);

/** Time reports: totals by project / member / task / client, billable amounts, costs, estimates and utilization. */
@Injectable()
export class TimeReportsService {
  constructor(
    private readonly db: Db,
    private readonly access: TimeAccess,
  ) {}

  report(q: TimeReportQuery): Promise<TimeReportDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      const { tz, currency } = await this.access.settings(tx, tenantId);
      const viewAll = auth.permissions.has('time.view_all');
      const to = q.to ?? zonedIsoDate(new Date(), tz);
      const from = q.from ?? `${to.slice(0, 7)}-01`;
      if (from > to) throw badRequest('`from` must be on or before `to`', 'INVALID_RANGE');
      if (isoDateDiffDays(from, to) + 1 > MAX_REPORT_DAYS)
        throw badRequest(`Reports can cover at most ${MAX_REPORT_DAYS} days`, 'RANGE_TOO_LARGE');

      let memberId = q.memberId === 'me' ? me : (q.memberId ?? null);
      if (!viewAll) {
        if (memberId && memberId !== me) throw forbidden('You can only report on your own time');
        memberId = me;
      }
      if (
        memberId &&
        memberId !== me &&
        !(await tx.membership.findFirst({ where: { id: memberId, tenantId }, select: { id: true } }))
      )
        throw notFound('Member');
      if (
        q.projectId &&
        !(await tx.project.findFirst({ where: { id: q.projectId, tenantId }, select: { id: true } }))
      )
        throw notFound('Project');
      const scope: TimeReportDto['scope'] = memberId === me ? 'own' : 'all';
      // Rates are confidential: amounts need people/finance access, except for your own time.
      const amountsVisible =
        scope === 'own' ||
        auth.permissions.has('employees.update') ||
        auth.permissions.has('finance.reports');

      const fromTs = zonedDayStart(from, tz).toISOString();
      const toTs = zonedDayStart(isoDateAddDays(to, 1), tz).toISOString();
      const filters = Prisma.sql`${memberId ? Prisma.sql`AND membership_id = ${memberId}::uuid` : Prisma.empty} ${q.projectId ? Prisma.sql`AND project_id = ${q.projectId}::uuid` : Prisma.empty}`;
      const raw = await tx.$queryRaw<RawGroup[]>`
        SELECT membership_id::text AS "membershipId", project_id::text AS "projectId", task_id::text AS "taskId", is_billable AS "isBillable",
               to_char((started_at AT TIME ZONE ${tz})::date, 'YYYY-MM-DD') AS "day", SUM(duration_minutes)::int AS "minutes"
        FROM time_entries
        WHERE tenant_id = ${tenantId}::uuid AND ended_at IS NOT NULL AND duration_minutes IS NOT NULL
          AND started_at >= ${fromTs}::timestamptz AND started_at < ${toTs}::timestamptz ${filters}
        GROUP BY 1, 2, 3, 4, 5`;
      const running = await tx.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM time_entries
        WHERE tenant_id = ${tenantId}::uuid AND ended_at IS NULL
          AND started_at >= ${fromTs}::timestamptz AND started_at < ${toTs}::timestamptz ${filters}`;
      const groups: ReportGroup[] = raw.map((r) => ({ ...r, minutes: Number(r.minutes) }));

      const ids = (pick: (g: ReportGroup) => string | null) => [
        ...new Set(groups.map(pick).filter((v): v is string => !!v)),
      ];
      const [projects, tasks, members] = await Promise.all([
        tx.project.findMany({
          where: { tenantId, id: { in: ids((g) => g.projectId) } },
          select: { id: true, code: true, name: true, client: { select: { id: true, name: true } } },
        }),
        tx.task.findMany({
          where: { tenantId, id: { in: ids((g) => g.taskId) } },
          select: {
            id: true,
            number: true,
            title: true,
            estimateHours: true,
            actualHours: true,
            project: { select: { code: true, name: true } },
          },
        }),
        tx.membership.findMany({
          where: { tenantId, id: { in: ids((g) => g.membershipId) } },
          include: {
            ...memberInclude,
            employee: {
              select: { billableRatePerHour: true, costRatePerHour: true, weeklyCapacityHours: true },
            },
          },
        }),
      ]);
      const projectMap = new Map(projects.map((p) => [p.id, p]));
      const taskMap = new Map(tasks.map((t) => [t.id, t]));
      const memberMap = new Map(members.map((m) => [m.id, m]));
      const rates = new Map<string, MemberRates>(
        members.map((m) => [
          m.id,
          { billable: m.employee?.billableRatePerHour ?? null, cost: m.employee?.costRatePerHour ?? null },
        ]),
      );

      const keyOf: Record<TimeReportQuery['groupBy'], (g: ReportGroup) => string> = {
        project: (g) => g.projectId ?? 'none',
        task: (g) => g.taskId ?? 'none',
        member: (g) => g.membershipId,
        client: (g) => (g.projectId && projectMap.get(g.projectId)?.client?.id) || 'none',
      };
      const days: string[] = [];
      for (let d = from; d <= to; d = isoDateAddDays(d, 1)) days.push(d);
      const agg = aggregateReport(groups, keyOf[q.groupBy], rates, days);

      const projectEstimates =
        q.groupBy === 'project' && agg.rows.size
          ? await tx.task.groupBy({
              by: ['projectId'],
              where: {
                tenantId,
                deletedAt: null,
                projectId: { in: [...agg.rows.keys()].filter((k) => k !== 'none') },
              },
              _sum: { estimateHours: true, actualHours: true },
            })
          : [];
      const estimateMap = new Map(projectEstimates.map((e) => [e.projectId, e._sum]));

      const label = (
        key: string,
      ): Pick<TimeReportRowDto, 'label' | 'sublabel' | 'estimateHours' | 'actualHours'> => {
        const none = { estimateHours: null, actualHours: null, sublabel: null };
        switch (q.groupBy) {
          case 'project': {
            const p = projectMap.get(key);
            if (!p) return { ...none, label: 'No project' };
            const est = estimateMap.get(p.id);
            return {
              label: `${p.code} · ${p.name}`,
              sublabel: p.client?.name ?? null,
              estimateHours: money(est?.estimateHours),
              actualHours: money(est?.actualHours),
            };
          }
          case 'task': {
            const t = taskMap.get(key);
            if (!t) return { ...none, label: 'No task' };
            return {
              label: `${t.project.code}-${t.number} · ${t.title}`,
              sublabel: t.project.name,
              estimateHours: money(t.estimateHours),
              actualHours: money(t.actualHours),
            };
          }
          case 'client': {
            const c = [...projectMap.values()].find((p) => p.client?.id === key)?.client;
            return { ...none, label: c?.name ?? 'No client' };
          }
          case 'member': {
            const m = toMemberRef(memberMap.get(key));
            return { ...none, label: m?.name ?? 'Former member', sublabel: m?.email ?? null };
          }
        }
      };

      const rows: TimeReportRowDto[] = [...agg.rows.entries()]
        .map(([key, b]) => ({
          key,
          ...label(key),
          minutes: b.minutes,
          billableMinutes: b.billableMinutes,
          nonBillableMinutes: b.minutes - b.billableMinutes,
          billableAmount: amountsVisible ? money(b.billableAmount) : null,
          cost: amountsVisible ? money(b.cost) : null,
        }))
        .sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label));

      let util: TimeUtilizationDto[] | null = null;
      if (viewAll) {
        const weekdays = countWeekdays(from, to);
        util = [...agg.members.entries()]
          .flatMap(([id, b]) => {
            const m = memberMap.get(id);
            const ref = toMemberRef(m);
            if (!ref) return [];
            const capacity = m?.employee ? Number(m.employee.weeklyCapacityHours) : null;
            return [
              {
                member: ref,
                minutes: b.minutes,
                billableMinutes: b.billableMinutes,
                ...utilization(b.minutes, b.billableMinutes, capacity, weekdays),
              },
            ];
          })
          .sort((a, b) => b.minutes - a.minutes || a.member.name.localeCompare(b.member.name));
      }

      const warnings: string[] = [];
      const runningCount = Number(running[0]?.n ?? 0);
      if (runningCount)
        warnings.push(
          `${runningCount === 1 ? '1 running timer is' : `${runningCount} running timers are`} not included until stopped.`,
        );
      if (amountsVisible && agg.missingBillableRate.size) {
        warnings.push(
          `${pluralPeople(agg.missingBillableRate.size)} billable time but no billable rate — that time adds nothing to billable amounts.`,
        );
      }
      if (amountsVisible && agg.missingCostRate.size)
        warnings.push(`${pluralPeople(agg.missingCostRate.size)} no cost rate — cost excludes their time.`);

      return {
        from,
        to,
        timezone: tz,
        currency,
        groupBy: q.groupBy,
        scope,
        amountsVisible,
        rows,
        totals: {
          minutes: agg.totals.minutes,
          billableMinutes: agg.totals.billableMinutes,
          nonBillableMinutes: agg.totals.minutes - agg.totals.billableMinutes,
          billableAmount: amountsVisible ? money(agg.totals.billableAmount) : null,
          cost: amountsVisible ? money(agg.totals.cost) : null,
        },
        daily: agg.daily,
        utilization: util,
        utilizationNote: util ? UTILIZATION_NOTE : null,
        warnings,
      };
    });
  }
}
