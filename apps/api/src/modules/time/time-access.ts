import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/db.service';
import { safeTimeZone } from './time.utils';

export interface ApproverScope {
  /** time.view_all: every timesheet in the company. */
  all: boolean;
  /** People on projects the caller manages or leads, plus their direct reports. */
  memberIds: Set<string>;
  /** Projects the caller manages or leads (timesheets with time on them are in scope). */
  projectIds: string[];
}

export interface InstantRange {
  gte: Date;
  lt: Date;
}

/**
 * Access rules and shared infrastructure for time tracking.
 * - Everyone with time.track sees and edits only their own time.
 * - time.view_all sees everyone's time, timesheets and reports.
 * - time.approve decides timesheets of people on projects the caller manages/leads (or of their
 *   direct reports); with time.view_all, of everyone. Nobody decides their own timesheet except the
 *   company owner.
 */
@Injectable()
export class TimeAccess {
  async settings(tx: Tx, tenantId: string): Promise<{ tz: string; currency: string }> {
    const p = await tx.companyProfile.findUnique({
      where: { tenantId },
      select: { timezone: true, currency: true },
    });
    return { tz: safeTimeZone(p?.timezone), currency: p?.currency ?? 'INR' };
  }

  /**
   * Serialises concurrent changes to one member's week (entries vs. submit/decisions) or timer, for
   * the rest of the transaction.
   */
  async lock(tx: Tx, key: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
  }

  lockWeek(tx: Tx, tenantId: string, membershipId: string, weekStart: string) {
    return this.lock(tx, `time:week:${tenantId}:${membershipId}:${weekStart}`);
  }

  lockTimer(tx: Tx, tenantId: string, membershipId: string) {
    return this.lock(tx, `time:timer:${tenantId}:${membershipId}`);
  }

  async approverScope(tx: Tx, auth: AuthContext): Promise<ApproverScope> {
    if (auth.permissions.has('time.view_all')) return { all: true, memberIds: new Set(), projectIds: [] };
    if (!auth.permissions.has('time.approve')) return { all: false, memberIds: new Set(), projectIds: [] };
    const tenantId = auth.tenantId!;
    const me = auth.membershipId!;
    const [projects, reports] = await Promise.all([
      tx.project.findMany({
        where: {
          tenantId,
          deletedAt: null,
          OR: [
            { managerId: me },
            { members: { some: { membershipId: me, role: { in: ['MANAGER', 'LEAD'] } } } },
          ],
        },
        select: { id: true, managerId: true, members: { select: { membershipId: true } } },
        take: 1000,
      }),
      tx.employeeProfile.findMany({
        where: { tenantId, reportingManagerId: me },
        select: { membershipId: true },
        take: 1000,
      }),
    ]);
    const memberIds = new Set<string>(reports.map((r) => r.membershipId));
    for (const p of projects) {
      if (p.managerId) memberIds.add(p.managerId);
      for (const m of p.members) memberIds.add(m.membershipId);
    }
    return { all: false, memberIds, projectIds: projects.map((p) => p.id) };
  }

  /** Prisma filter for timesheets inside the scope. */
  scopeWhere(scope: ApproverScope): Prisma.TimesheetWhereInput {
    if (scope.all) return {};
    const or: Prisma.TimesheetWhereInput[] = [];
    if (scope.memberIds.size) or.push({ membershipId: { in: [...scope.memberIds] } });
    if (scope.projectIds.length) or.push({ entries: { some: { projectId: { in: scope.projectIds } } } });
    return or.length ? { OR: or } : { id: { in: [] } };
  }

  /** Whether `membershipId`'s week falls inside the scope (member of a managed project, report, or time on one). */
  async inScope(
    tx: Tx,
    tenantId: string,
    scope: ApproverScope,
    membershipId: string,
    week: InstantRange,
  ): Promise<boolean> {
    if (scope.all || scope.memberIds.has(membershipId)) return true;
    if (!scope.projectIds.length) return false;
    const n = await tx.timeEntry.count({
      where: { tenantId, membershipId, startedAt: week, projectId: { in: scope.projectIds } },
    });
    return n > 0;
  }
}
