import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  LOCKED_TIMESHEET_STATUSES,
  formatDuration,
  isoDateAddDays,
  weekDates,
  weekStartOf,
  type MemberRef,
  type ProjectRef,
  type RejectTimesheetInput,
  type TimesheetApprovalsQuery,
  type TimesheetDto,
  type TimesheetQuery,
  type TimesheetRowDto,
  type TimesheetSummaryDto,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { dateOnly } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { conflict, forbidden, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { TimeEntriesService, weekRange } from './time-entries.service';
import { TimeAccess, type InstantRange } from './time-access';
import {
  entryInclude,
  isLocked,
  timesheetInclude,
  toEntryDto,
  toTimesheetSummary,
  weekKey,
  weekLabel,
  type TimesheetRow,
} from './time.mappers';
import { dateValue } from './time.utils';

const memberWithCapacity = { ...memberInclude, employee: { select: { weeklyCapacityHours: true } } } as const;
type MemberRow = Prisma.MembershipGetPayload<{ include: typeof memberWithCapacity }>;

interface NotificationDraft {
  type: string;
  title: string;
  body?: string | null;
  link: string;
  data: Record<string, unknown>;
  /** Idempotency key: a recipient never gets two notifications with the same key. */
  dedupeKey: string;
}

/** Weekly timesheets: week grid, submission, approval workflow and approver notifications. */
@Injectable()
export class TimesheetsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly access: TimeAccess,
    private readonly entries: TimeEntriesService,
  ) {}

  get(weekParam: string, q: TimesheetQuery): Promise<TimesheetDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const weekStart = weekStartOf(weekParam);
      const memberId = !q.memberId || q.memberId === 'me' ? me : q.memberId;
      const member = await tx.membership.findFirst({
        where: { id: memberId, tenantId },
        include: memberWithCapacity,
      });
      if (!member) throw notFound('Member');
      const scope = await this.access.approverScope(tx, auth);
      const inScope = await this.access.inScope(tx, tenantId, scope, memberId, weekRange(weekStart, tz));
      if (memberId !== me && !inScope)
        throw forbidden('You can only see timesheets of people on projects you manage');
      return this.sheet(tx, auth, tz, member, weekStart, inScope);
    });
  }

  submit(weekParam: string): Promise<TimesheetDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const weekStart = weekStartOf(weekParam);
      const range = weekRange(weekStart, tz);
      await this.access.lockWeek(tx, tenantId, me, weekStart);
      const key = {
        tenantId_membershipId_weekStart: { tenantId, membershipId: me, weekStart: dateValue(weekStart) },
      };
      const existing = await tx.timesheet.findUnique({ where: key, select: { status: true } });
      if (existing && isLocked(existing.status)) {
        throw conflict(
          existing.status === 'APPROVED'
            ? 'This week is already approved'
            : 'This week has already been submitted',
          'TIMESHEET_LOCKED',
        );
      }
      if (
        await tx.timeEntry.count({ where: { tenantId, membershipId: me, startedAt: range, endedAt: null } })
      ) {
        throw conflict('Stop your running timer before submitting this week', 'TIMER_RUNNING');
      }
      const done = {
        tenantId,
        membershipId: me,
        startedAt: range,
        endedAt: { not: null },
      } satisfies Prisma.TimeEntryWhereInput;
      const [all, billable] = await Promise.all([
        tx.timeEntry.aggregate({ where: done, _sum: { durationMinutes: true }, _count: { _all: true } }),
        tx.timeEntry.aggregate({ where: { ...done, isBillable: true }, _sum: { durationMinutes: true } }),
      ]);
      if (!all._count._all)
        throw new BadRequestException({
          message: 'There is no time logged in this week',
          code: 'EMPTY_TIMESHEET',
        });
      const totalMinutes = all._sum.durationMinutes ?? 0;
      const billableMinutes = billable._sum.durationMinutes ?? 0;
      const data = {
        status: 'SUBMITTED' as const,
        totalMinutes,
        billableMinutes,
        submittedAt: new Date(),
        decidedById: null,
        decidedAt: null,
        rejectionReason: null,
      };
      const sheet = await tx.timesheet.upsert({
        where: key,
        create: { tenantId, membershipId: me, weekStart: dateValue(weekStart), ...data },
        update: data,
      });
      await tx.timeEntry.updateMany({
        where: { tenantId, membershipId: me, startedAt: range },
        data: { timesheetId: sheet.id },
      });

      const summary = `${formatDuration(totalMinutes)} (${formatDuration(billableMinutes)} billable)`;
      await this.audit.record(tx, {
        action: 'timesheet.submitted',
        entityType: 'timesheet',
        entityId: sheet.id,
        summary: `Submitted timesheet for the week of ${weekLabel(weekStart)} · ${summary}`,
      });
      await this.events.publish(tx, 'timesheet.submitted', {
        timesheetId: sheet.id,
        membershipId: me,
        weekStart,
        totalMinutes,
        billableMinutes,
        actorMembershipId: me,
      });
      await this.notify(tx, tenantId, await this.approverRecipients(tx, tenantId, me, range), {
        type: 'timesheet.submitted',
        title: `${auth.name} submitted a timesheet for approval`,
        body: `Week of ${weekLabel(weekStart)} · ${summary}`,
        link: '/time?tab=approvals',
        data: { timesheetId: sheet.id, weekStart, membershipId: me },
        dedupeKey: `timesheet:${sheet.id}:submitted:${sheet.submittedAt!.toISOString()}`,
      });

      const member = await tx.membership.findFirstOrThrow({
        where: { id: me, tenantId },
        include: memberWithCapacity,
      });
      return this.sheet(tx, auth, tz, member, weekStart, true);
    });
  }

  approve(id: string): Promise<TimesheetSummaryDto> {
    return this.decide(id, 'APPROVED');
  }

  reject(id: string, input: RejectTimesheetInput): Promise<TimesheetSummaryDto> {
    return this.decide(id, 'REJECTED', input.reason);
  }

  /** Back to DRAFT: approvers (not for their own sheet) and the company owner; members may withdraw a submitted sheet. */
  reopen(id: string): Promise<TimesheetSummaryDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const sheet = await this.load(tx, tenantId, id);
      const weekStart = dateOnly(sheet.weekStart)!;
      const isMine = sheet.membershipId === me;
      const approver = await this.canDecide(tx, auth, sheet.membershipId, weekStart, tz);
      const allowed =
        auth.isOwner ||
        approver ||
        (isMine && sheet.status === 'SUBMITTED' && auth.permissions.has('time.track'));
      if (!allowed) {
        throw forbidden(
          isMine
            ? 'Only an approver can reopen an approved timesheet'
            : 'You can only reopen timesheets of people on projects you manage',
        );
      }
      if (!isLocked(sheet.status))
        throw conflict('Only submitted or approved timesheets can be reopened', 'INVALID_STATUS');
      await this.access.lockWeek(tx, tenantId, sheet.membershipId, weekStart);
      const res = await tx.timesheet.updateMany({
        where: { id, tenantId, status: { in: [...LOCKED_TIMESHEET_STATUSES] } },
        data: {
          status: 'DRAFT',
          submittedAt: null,
          decidedById: null,
          decidedAt: null,
          rejectionReason: null,
        },
      });
      if (!res.count)
        throw conflict('This timesheet changed in the meantime — refresh and try again', 'INVALID_STATUS');
      const who = isMine ? 'their own' : `${memberName(sheet)}'s`;
      await this.audit.record(tx, {
        action: 'timesheet.reopened',
        entityType: 'timesheet',
        entityId: id,
        summary: `Reopened ${who} ${sheet.status.toLowerCase()} timesheet for the week of ${weekLabel(weekStart)}`,
        changes: { status: { from: sheet.status, to: 'DRAFT' } },
      });
      if (!isMine) {
        await this.notify(tx, tenantId, [sheet.membershipId], {
          type: 'timesheet.reopened',
          title: `Your timesheet for the week of ${weekLabel(weekStart)} was reopened`,
          body: `${auth.name} reopened it — you can edit your time and submit it again.`,
          link: `/time?tab=timesheet&week=${weekStart}`,
          data: { timesheetId: id, weekStart },
          dedupeKey: `timesheet:${id}:reopened:${sheet.updatedAt.toISOString()}`,
        });
      }
      return this.summary(tx, tenantId, id);
    });
  }

  /** Timesheets the caller may decide: pending (SUBMITTED) by default, or recently decided. */
  approvals(q: TimesheetApprovalsQuery): Promise<TimesheetSummaryDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const scope = await this.access.approverScope(tx, auth);
      const where: Prisma.TimesheetWhereInput = {
        AND: [
          { tenantId, status: q.status },
          auth.isOwner ? {} : { membershipId: { not: auth.membershipId! } },
          this.access.scopeWhere(scope),
        ],
      };
      const rows = await tx.timesheet.findMany({
        where,
        include: timesheetInclude,
        orderBy:
          q.status === 'SUBMITTED' ? [{ weekStart: 'asc' }, { submittedAt: 'asc' }] : [{ updatedAt: 'desc' }],
        take: 200,
      });
      return this.summaries(tx, tenantId, rows);
    });
  }

  // ─────────────────────────── Internals ───────────────────────────

  private decide(id: string, status: 'APPROVED' | 'REJECTED', reason?: string): Promise<TimesheetSummaryDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const me = auth.membershipId!;
      const { tz } = await this.access.settings(tx, tenantId);
      const sheet = await this.load(tx, tenantId, id);
      const weekStart = dateOnly(sheet.weekStart)!;
      if (sheet.membershipId === me && !auth.isOwner)
        throw forbidden('You cannot approve or reject your own timesheet', 'SELF_APPROVAL');
      if (!(await this.canDecide(tx, auth, sheet.membershipId, weekStart, tz))) {
        throw forbidden('You can only decide timesheets of people on projects you manage', 'OUT_OF_SCOPE');
      }
      if (sheet.status !== 'SUBMITTED')
        throw conflict(
          `This timesheet is ${sheet.status.toLowerCase()}, not awaiting approval`,
          'INVALID_STATUS',
        );
      await this.access.lockWeek(tx, tenantId, sheet.membershipId, weekStart);
      const decidedAt = new Date();
      const res = await tx.timesheet.updateMany({
        where: { id, tenantId, status: 'SUBMITTED' },
        data: { status, decidedById: me, decidedAt, rejectionReason: status === 'REJECTED' ? reason! : null },
      });
      if (!res.count)
        throw conflict('This timesheet was already decided — refresh and try again', 'INVALID_STATUS');

      const approved = status === 'APPROVED';
      const verb = approved ? 'approved' : 'rejected';
      const hours = `${formatDuration(sheet.totalMinutes)} (${formatDuration(sheet.billableMinutes)} billable)`;
      await this.audit.record(tx, {
        action: `timesheet.${verb}`,
        entityType: 'timesheet',
        entityId: id,
        summary: `${approved ? 'Approved' : 'Rejected'} ${memberName(sheet)}'s timesheet for the week of ${weekLabel(weekStart)} · ${hours}`,
        changes: { status: { from: 'SUBMITTED', to: status }, ...(reason ? { reason } : {}) },
      });
      await this.events.publish(tx, approved ? 'timesheet.approved' : 'timesheet.rejected', {
        timesheetId: id,
        membershipId: sheet.membershipId,
        weekStart,
        totalMinutes: sheet.totalMinutes,
        billableMinutes: sheet.billableMinutes,
        decidedByMembershipId: me,
        actorMembershipId: me,
        ...(reason ? { reason } : {}),
      });
      if (sheet.membershipId !== me) {
        await this.notify(tx, tenantId, [sheet.membershipId], {
          type: `timesheet.${verb}`,
          title: approved
            ? `Your timesheet for the week of ${weekLabel(weekStart)} was approved`
            : `Your timesheet for the week of ${weekLabel(weekStart)} needs changes`,
          body: approved ? `${hours} approved by ${auth.name}.` : `${auth.name}: ${reason}`,
          link: `/time?tab=timesheet&week=${weekStart}`,
          data: { timesheetId: id, weekStart, status },
          dedupeKey: `timesheet:${id}:${verb}:${decidedAt.toISOString()}`,
        });
      }
      return this.summary(tx, tenantId, id);
    });
  }

  private async load(tx: Tx, tenantId: string, id: string): Promise<TimesheetRow> {
    const sheet = await tx.timesheet.findFirst({ where: { id, tenantId }, include: timesheetInclude });
    if (!sheet) throw notFound('Timesheet');
    return sheet;
  }

  /** time.approve, never for your own sheet (unless company owner), and the member is in the approver's scope. */
  private async canDecide(
    tx: Tx,
    auth: AuthContext,
    membershipId: string,
    weekStart: string,
    tz: string,
  ): Promise<boolean> {
    if (!auth.permissions.has('time.approve')) return false;
    if (membershipId === auth.membershipId && !auth.isOwner) return false;
    const scope = await this.access.approverScope(tx, auth);
    return this.access.inScope(tx, auth.tenantId!, scope, membershipId, weekRange(weekStart, tz));
  }

  /** Week grid (days × projects), totals, flags and entries of one member's week. */
  private async sheet(
    tx: Tx,
    auth: AuthContext,
    tz: string,
    member: MemberRow,
    weekStart: string,
    inScope: boolean,
  ): Promise<TimesheetDto> {
    const tenantId = auth.tenantId!;
    const me = auth.membershipId!;
    const days = weekDates(weekStart);
    const [sheet, rows] = await Promise.all([
      tx.timesheet.findUnique({
        where: {
          tenantId_membershipId_weekStart: {
            tenantId,
            membershipId: member.id,
            weekStart: dateValue(weekStart),
          },
        },
      }),
      tx.timeEntry.findMany({
        where: { tenantId, membershipId: member.id, startedAt: weekRange(weekStart, tz) },
        include: entryInclude,
        orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
        take: 1000,
      }),
    ]);
    const status = sheet?.status ?? 'DRAFT';
    const ctx = await this.entries.entryContext(tx, auth, tz, []);
    if (sheet) ctx.weekStatus.set(weekKey(member.id, weekStart), sheet.status);
    const entries = rows.map((r) => toEntryDto(r, ctx));

    const dayIndex = new Map(days.map((d, i) => [d, i]));
    const totals = days.map((date) => ({ date, minutes: 0, billableMinutes: 0 }));
    const byProject = new Map<string, TimesheetRowDto>();
    let total = 0;
    let billable = 0;
    let completed = 0;
    let running = false;
    for (const e of entries) {
      if (e.isRunning || e.durationMinutes === null) {
        running = true;
        continue;
      }
      const i = dayIndex.get(e.date);
      if (i === undefined) continue;
      completed++;
      const key = e.project?.id ?? 'none';
      let row = byProject.get(key);
      if (!row)
        byProject.set(
          key,
          (row = { project: e.project, minutes: [0, 0, 0, 0, 0, 0, 0], totalMinutes: 0, billableMinutes: 0 }),
        );
      row.minutes[i]! += e.durationMinutes;
      row.totalMinutes += e.durationMinutes;
      totals[i]!.minutes += e.durationMinutes;
      total += e.durationMinutes;
      if (e.isBillable) {
        row.billableMinutes += e.durationMinutes;
        totals[i]!.billableMinutes += e.durationMinutes;
        billable += e.durationMinutes;
      }
    }
    const gridRows = [...byProject.values()].sort((a, b) =>
      !a.project ? 1 : !b.project ? -1 : a.project.code.localeCompare(b.project.code),
    );

    const isMine = member.id === me;
    const locked = isLocked(status);
    let submitBlockedReason: string | null = null;
    if (isMine) {
      if (!auth.permissions.has('time.track')) submitBlockedReason = 'Your role cannot submit timesheets';
      else if (status === 'SUBMITTED') submitBlockedReason = 'Submitted — waiting for approval';
      else if (status === 'APPROVED') submitBlockedReason = 'Approved';
      else if (running) submitBlockedReason = 'Stop the running timer before submitting';
      else if (!completed) submitBlockedReason = 'Log some time in this week first';
    }
    const approver = auth.permissions.has('time.approve') && inScope && (!isMine || auth.isOwner);
    const decidedBy = sheet?.decidedById ? await this.memberRef(tx, tenantId, sheet.decidedById) : null;
    const capacity = member.employee ? Number(member.employee.weeklyCapacityHours) : null;
    return {
      id: sheet?.id ?? null,
      member: toMemberRef(member)!,
      weekStart,
      weekEnd: isoDateAddDays(weekStart, 6),
      timezone: tz,
      status,
      days: totals,
      rows: gridRows,
      totalMinutes: total,
      billableMinutes: billable,
      nonBillableMinutes: total - billable,
      capacityMinutes: capacity === null ? null : Math.round(capacity * 60),
      entryCount: completed,
      hasRunningTimer: running,
      submittedAt: sheet?.submittedAt?.toISOString() ?? null,
      decidedAt: sheet?.decidedAt?.toISOString() ?? null,
      decidedBy,
      rejectionReason: sheet?.rejectionReason ?? null,
      isMine,
      locked,
      canSubmit: isMine && !submitBlockedReason,
      submitBlockedReason,
      canDecide: !!sheet && status === 'SUBMITTED' && approver,
      canReopen:
        !!sheet &&
        locked &&
        (approver ||
          auth.isOwner ||
          (isMine && status === 'SUBMITTED' && auth.permissions.has('time.track'))),
      entries,
    };
  }

  private async summary(tx: Tx, tenantId: string, id: string): Promise<TimesheetSummaryDto> {
    const [row] = await this.summaries(tx, tenantId, [await this.load(tx, tenantId, id)]);
    return row!;
  }

  /** Adds deciders and the projects of each sheet's (submitted) entries. */
  private async summaries(tx: Tx, tenantId: string, rows: TimesheetRow[]): Promise<TimesheetSummaryDto[]> {
    if (!rows.length) return [];
    const deciderIds = [...new Set(rows.map((r) => r.decidedById).filter((v): v is string => !!v))];
    const [deciders, links] = await Promise.all([
      deciderIds.length
        ? tx.membership.findMany({ where: { tenantId, id: { in: deciderIds } }, include: memberInclude })
        : [],
      tx.timeEntry.groupBy({
        by: ['timesheetId', 'projectId'],
        where: { tenantId, timesheetId: { in: rows.map((r) => r.id) }, projectId: { not: null } },
      }),
    ]);
    const projectIds = [...new Set(links.map((l) => l.projectId!))];
    const projectRows = projectIds.length
      ? await tx.project.findMany({
          where: { tenantId, id: { in: projectIds } },
          select: { id: true, code: true, name: true },
        })
      : [];
    const projectMap = new Map(projectRows.map((p) => [p.id, p]));
    const deciderMap = new Map(deciders.map((d) => [d.id, toMemberRef(d)]));
    const projects = new Map<string, ProjectRef[]>();
    for (const l of links) {
      const p = projectMap.get(l.projectId!);
      if (p) projects.set(l.timesheetId!, [...(projects.get(l.timesheetId!) ?? []), p]);
    }
    return rows.map((r) =>
      toTimesheetSummary(
        r,
        r.decidedById ? (deciderMap.get(r.decidedById) ?? null) : null,
        (projects.get(r.id) ?? []).sort((a, b) => a.code.localeCompare(b.code)),
      ),
    );
  }

  private async memberRef(tx: Tx, tenantId: string, id: string): Promise<MemberRef | null> {
    return toMemberRef(await tx.membership.findFirst({ where: { id, tenantId }, include: memberInclude }));
  }

  /**
   * Who should hear about a submitted timesheet: managers/leads of the projects with time in the week and
   * the member's reporting manager — if they can approve. Falls back to company-wide approvers.
   */
  private async approverRecipients(
    tx: Tx,
    tenantId: string,
    membershipId: string,
    range: InstantRange,
  ): Promise<string[]> {
    const used = await tx.timeEntry.findMany({
      where: { tenantId, membershipId, startedAt: range, projectId: { not: null } },
      distinct: ['projectId'],
      select: { projectId: true },
    });
    const projectIds = used.map((u) => u.projectId!);
    const [projects, profile] = await Promise.all([
      projectIds.length
        ? tx.project.findMany({
            where: { tenantId, id: { in: projectIds }, deletedAt: null },
            select: {
              managerId: true,
              members: { where: { role: { in: ['MANAGER', 'LEAD'] } }, select: { membershipId: true } },
            },
          })
        : [],
      tx.employeeProfile.findFirst({
        where: { tenantId, membershipId },
        select: { reportingManagerId: true },
      }),
    ]);
    const candidates = new Set<string>();
    for (const p of projects) {
      if (p.managerId) candidates.add(p.managerId);
      for (const m of p.members) candidates.add(m.membershipId);
    }
    if (profile?.reportingManagerId) candidates.add(profile.reportingManagerId);
    candidates.delete(membershipId);
    const active: Prisma.MembershipWhereInput = { tenantId, status: 'ACTIVE', id: { not: membershipId } };
    const direct = candidates.size
      ? await tx.membership.findMany({
          where: {
            AND: [
              active,
              { id: { in: [...candidates] } },
              { OR: [{ isOwner: true }, { role: { permissions: { has: 'time.approve' } } }] },
            ],
          },
          select: { id: true },
        })
      : [];
    if (direct.length) return direct.map((m) => m.id);
    const fallback = await tx.membership.findMany({
      where: {
        AND: [
          active,
          {
            OR: [
              { isOwner: true },
              { role: { permissions: { hasEvery: ['time.approve', 'time.view_all'] } } },
            ],
          },
        ],
      },
      select: { id: true },
      orderBy: { joinedAt: 'asc' },
      take: 20,
    });
    return fallback.map((m) => m.id);
  }

  /** Creates in-app notifications directly (idempotent per recipient + dedupe key; active members only). */
  private async notify(tx: Tx, tenantId: string, recipientIds: string[], n: NotificationDraft) {
    const ids = [...new Set(recipientIds)];
    if (!ids.length) return;
    const [active, existing] = await Promise.all([
      tx.membership.findMany({
        where: { tenantId, id: { in: ids }, status: 'ACTIVE' },
        select: { id: true },
      }),
      tx.notification.findMany({
        where: { tenantId, recipientId: { in: ids }, data: { path: ['dedupeKey'], equals: n.dedupeKey } },
        select: { recipientId: true },
      }),
    ]);
    const seen = new Set(existing.map((e) => e.recipientId));
    const fresh = active.map((a) => a.id).filter((id) => !seen.has(id));
    if (!fresh.length) return;
    await tx.notification.createMany({
      data: fresh.map((recipientId) => ({
        tenantId,
        recipientId,
        type: n.type,
        title: n.title.slice(0, 250),
        body: n.body ? n.body.slice(0, 500) : null,
        link: n.link,
        data: { ...n.data, dedupeKey: n.dedupeKey } as Prisma.InputJsonObject,
      })),
    });
  }
}

function memberName(sheet: TimesheetRow): string {
  return `${sheet.membership.user.firstName} ${sheet.membership.user.lastName}`.trim();
}
