import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ACTIVE_PROJECT_STATUSES,
  OPEN_TASK_STATUSES,
  type deactivateEmployeeSchema,
  type EmployeeDetailDto,
  type EmployeeDto,
  type EmployeeListQuery,
  type EmployeeOptionDto,
  type Paginated,
  type UpdateEmployee,
  type WorkloadDto,
} from '@splec/shared';
import type { z } from 'zod';
import { memberInclude, toMemberRef } from '../../common/members';
import { pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money, toDate } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { can, requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { badRequest, changesOf, fullName } from './people.util';
import { assertSeatsAvailable } from './seats';

type DeactivateData = z.output<typeof deactivateEmployeeSchema>;

export const WORKLOAD_NOTE =
  'Workload is an indicator, not a performance score. Completed-task counts ignore task size, complexity, reviews, mentoring, ' +
  'support and other work that is not tracked as tasks — use them to balance load, not to judge productivity.';

const employeeInclude = {
  user: memberInclude.user,
  role: { select: { id: true, key: true, name: true } },
  employee: {
    include: {
      department: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
      reportingManager: { include: memberInclude },
    },
  },
} satisfies Prisma.MembershipInclude;

type MembershipRow = Prisma.MembershipGetPayload<{ include: typeof employeeInclude }>;

function toEmployeeDto(m: MembershipRow): EmployeeDto {
  return {
    membershipId: m.id,
    userId: m.user.id,
    name: fullName(m.user),
    email: m.user.email,
    avatarUrl: m.user.avatarUrl,
    role: m.role,
    isOwner: m.isOwner,
    status: m.status,
    employeeCode: m.employee?.employeeCode ?? null,
    designation: m.employee?.designation ?? null,
    department: m.employee?.department ?? null,
    employmentType: m.employee?.employmentType ?? 'FULL_TIME',
    employmentStatus: m.employee?.employmentStatus ?? 'ACTIVE',
    joiningDate: dateOnly(m.employee?.joiningDate),
    joinedAt: m.joinedAt.toISOString(),
    lastActiveAt: m.lastActiveAt?.toISOString() ?? null,
  };
}

function sortOrder(sort: string | undefined): Prisma.MembershipOrderByWithRelationInput[] {
  const desc = sort?.startsWith('-');
  const dir: Prisma.SortOrder = desc ? 'desc' : 'asc';
  switch (desc ? sort!.slice(1) : sort) {
    case 'email':
      return [{ user: { email: dir } }];
    case 'joinedAt':
      return [{ joinedAt: dir }];
    case 'lastActiveAt':
      return [{ lastActiveAt: { sort: dir, nulls: 'last' } }];
    case 'employeeCode':
      return [{ employee: { employeeCode: dir } }];
    case 'name':
      return [{ user: { firstName: dir } }, { user: { lastName: dir } }];
    default:
      return [{ isOwner: 'desc' }, { user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }];
  }
}

/** Next free `EMP-###` code for the company. */
export async function nextEmployeeCode(tx: Tx, tenantId: string): Promise<string> {
  const rows = await tx.employeeProfile.findMany({
    where: { tenantId, employeeCode: { startsWith: 'EMP-' } },
    select: { employeeCode: true },
  });
  const max = rows.reduce((acc, r) => {
    const n = /^EMP-(\d+)$/.exec(r.employeeCode ?? '')?.[1];
    return n ? Math.max(acc, Number(n)) : acc;
  }, 0);
  return `EMP-${String(max + 1).padStart(3, '0')}`;
}

@Injectable()
export class EmployeesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  list(q: EmployeeListQuery): Promise<Paginated<EmployeeDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const and: Prisma.MembershipWhereInput[] = [];
      if (q.q) {
        const contains = { contains: q.q, mode: 'insensitive' as const };
        const parts = q.q.split(/\s+/).filter(Boolean);
        and.push({
          OR: [
            { user: { email: contains } },
            { user: { firstName: contains } },
            { user: { lastName: contains } },
            ...(parts.length === 2
              ? [{ user: { firstName: { contains: parts[0], mode: 'insensitive' as const }, lastName: { contains: parts[1], mode: 'insensitive' as const } } }]
              : []),
            { employee: { employeeCode: contains } },
            { employee: { designation: contains } },
          ],
        });
      }
      const where: Prisma.MembershipWhereInput = {
        tenantId: auth.tenantId!,
        // The employee directory lists staff only; client-portal users are managed under Client Portal.
        role: { key: { not: 'client' } },
        status: q.status ?? { in: ['ACTIVE', 'SUSPENDED'] },
        ...(q.roleId ? { roleId: q.roleId } : {}),
        ...(q.departmentId ? { employee: { departmentId: q.departmentId } } : {}),
        ...(and.length ? { AND: and } : {}),
      };
      const [rows, total] = await Promise.all([
        tx.membership.findMany({ where, include: employeeInclude, orderBy: sortOrder(q.sort), ...pageArgs(q) }),
        tx.membership.count({ where }),
      ]);
      return paginated(rows.map(toEmployeeDto), total, q);
    });
  }

  /** Minimal active-member list for pickers (assignees, managers, department heads). Excludes portal clients. */
  options(): Promise<EmployeeOptionDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.membership.findMany({
        where: { tenantId: auth.tenantId!, status: 'ACTIVE', role: { key: { not: 'client' } } },
        include: { user: memberInclude.user, employee: { select: { designation: true } } },
        orderBy: [{ user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }],
        take: 1000,
      });
      return rows.map((m) => ({
        membershipId: m.id,
        name: fullName(m.user),
        email: m.user.email,
        avatarUrl: m.user.avatarUrl,
        designation: m.employee?.designation ?? null,
      }));
    });
  }

  private async load(tx: Tx, membershipId: string) {
    const auth = requireAuth();
    return assertFound(
      await tx.membership.findFirst({
        where: { id: membershipId, tenantId: auth.tenantId!, status: { not: 'REMOVED' } },
        include: employeeInclude,
      }),
      'Employee',
    );
  }

  get(membershipId: string): Promise<EmployeeDetailDto> {
    return this.db.tenant(async (tx) => this.detail(tx, await this.load(tx, membershipId)));
  }

  private async detail(tx: Tx, m: MembershipRow): Promise<EmployeeDetailDto> {
    const capacity = m.employee ? Number(m.employee.weeklyCapacityHours) : 40;
    // Rates are commercially sensitive: only HR/finance managers and the person themselves see them.
    const showRates = can('employees.update') || can('finance.reports') || m.id === requireAuth().membershipId;
    return {
      ...toEmployeeDto(m),
      phone: m.employee?.phone ?? null,
      branch: m.employee?.branch ?? null,
      exitDate: dateOnly(m.employee?.exitDate),
      skills: m.employee?.skills ?? [],
      experienceYears: m.employee?.experienceYears != null ? Number(m.employee.experienceYears) : null,
      reportingManager: toMemberRef(m.employee?.reportingManager),
      costRatePerHour: showRates ? money(m.employee?.costRatePerHour) : null,
      billableRatePerHour: showRates ? money(m.employee?.billableRatePerHour) : null,
      ratesVisible: showRates,
      weeklyCapacityHours: capacity,
      workload: await this.computeWorkload(tx, m.id, capacity),
    };
  }

  workload(membershipId: string): Promise<WorkloadDto> {
    return this.db.tenant(async (tx) => {
      const m = await this.load(tx, membershipId);
      return this.computeWorkload(tx, m.id, m.employee ? Number(m.employee.weeklyCapacityHours) : 40);
    });
  }

  private async computeWorkload(tx: Tx, membershipId: string, capacity: number): Promise<WorkloadDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const openWhere: Prisma.TaskWhereInput = {
      tenantId,
      assigneeId: membershipId,
      deletedAt: null,
      status: { in: OPEN_TASK_STATUSES },
      project: { deletedAt: null },
    };
    const [openTasks, overdueTasks, completedLast30Days, hours, unestimated, projects] = await Promise.all([
      tx.task.count({ where: openWhere }),
      tx.task.count({ where: { ...openWhere, dueDate: { lt: today } } }),
      tx.task.count({ where: { tenantId, assigneeId: membershipId, deletedAt: null, status: 'DONE', completedAt: { gte: since } } }),
      tx.task.aggregate({ where: openWhere, _sum: { estimateHours: true } }),
      tx.task.count({ where: { ...openWhere, estimateHours: null } }),
      tx.project.findMany({
        where: {
          tenantId,
          deletedAt: null,
          status: { in: ACTIVE_PROJECT_STATUSES },
          OR: [{ managerId: membershipId }, { members: { some: { membershipId } } }],
        },
        select: { id: true, code: true, name: true, managerId: true, members: { where: { membershipId }, select: { role: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);
    const estimatedOpenHours = Math.round(Number(hours._sum.estimateHours ?? 0) * 10) / 10;
    return {
      membershipId,
      openTasks,
      overdueTasks,
      completedLast30Days,
      activeProjects: projects.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        role: p.managerId === membershipId ? 'MANAGER' : (p.members[0]?.role ?? 'MEMBER'),
      })),
      estimatedOpenHours,
      unestimatedOpenTasks: unestimated,
      weeklyCapacityHours: capacity,
      utilizationPercent: capacity > 0 ? Math.round((estimatedOpenHours / capacity) * 100) : null,
      note: WORKLOAD_NOTE,
    };
  }

  update(membershipId: string, input: UpdateEmployee): Promise<EmployeeDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = await this.load(tx, membershipId);
      const { roleId, ...profile } = input;

      if (roleId && roleId !== before.roleId) {
        if (before.isOwner) throw forbidden("The company owner's role cannot be changed", 'OWNER_ROLE_LOCKED');
        if (before.id === auth.membershipId) throw forbidden('You cannot change your own role', 'SELF_ROLE_CHANGE');
        const role = await tx.role.findFirst({ where: { id: roleId, tenantId } });
        if (!role) throw badRequest('Role not found', 'INVALID_REFERENCE', [{ path: 'roleId', message: 'Role not found' }]);
        if (role.key === 'owner') {
          throw forbidden('The owner role cannot be assigned. Ownership transfer is a separate action.', 'OWNER_ROLE_RESERVED');
        }
        await tx.membership.update({ where: { id: membershipId }, data: { roleId } });
      }

      if (profile.departmentId && !(await tx.department.findFirst({ where: { id: profile.departmentId, tenantId } }))) {
        throw badRequest('Department not found', 'INVALID_REFERENCE', [{ path: 'departmentId', message: 'Department not found' }]);
      }
      if (profile.branchId && !(await tx.branch.findFirst({ where: { id: profile.branchId, tenantId } }))) {
        throw badRequest('Branch not found', 'INVALID_REFERENCE', [{ path: 'branchId', message: 'Branch not found' }]);
      }
      if (profile.reportingManagerId) {
        if (profile.reportingManagerId === membershipId) {
          throw badRequest('Someone cannot report to themselves', 'VALIDATION_ERROR', [{ path: 'reportingManagerId', message: 'Choose someone else' }]);
        }
        const mgr = await tx.membership.findFirst({ where: { id: profile.reportingManagerId, tenantId, status: 'ACTIVE' } });
        if (!mgr) throw badRequest('Reporting manager not found', 'INVALID_REFERENCE', [{ path: 'reportingManagerId', message: 'Not an active member' }]);
        await this.assertNoReportingCycle(tx, tenantId, membershipId, profile.reportingManagerId);
      }
      if (profile.employeeCode) {
        const dup = await tx.employeeProfile.findFirst({
          where: { tenantId, employeeCode: { equals: profile.employeeCode, mode: 'insensitive' }, membershipId: { not: membershipId } },
        });
        if (dup) throw conflict(`Employee code ${profile.employeeCode} is already in use`, 'DUPLICATE_CODE');
      }
      const joining = profile.joiningDate !== undefined ? profile.joiningDate : dateOnly(before.employee?.joiningDate);
      const exit = profile.exitDate !== undefined ? profile.exitDate : dateOnly(before.employee?.exitDate);
      if (joining && exit && exit.slice(0, 10) < joining.slice(0, 10)) {
        throw badRequest('Exit date cannot be before the joining date', 'VALIDATION_ERROR', [{ path: 'exitDate', message: 'Before joining date' }]);
      }

      const data = {
        ...profile,
        employeeCode: profile.employeeCode === null ? undefined : profile.employeeCode,
        joiningDate: toDate(profile.joiningDate),
        exitDate: toDate(profile.exitDate),
      };
      if (before.employee) {
        await tx.employeeProfile.update({ where: { membershipId }, data });
      } else {
        await tx.employeeProfile.create({
          data: { ...data, tenantId, membershipId, employeeCode: data.employeeCode ?? (await nextEmployeeCode(tx, tenantId)) },
        });
      }

      const after = await this.load(tx, membershipId);
      const changes = {
        ...(before.employee && after.employee ? changesOf(before.employee, pick(after.employee, Object.keys(profile))) : {}),
        ...(roleId && roleId !== before.roleId ? { role: { from: before.role.name, to: after.role.name } } : {}),
      };
      if (Object.keys(changes).length) {
        await this.audit.record(tx, {
          action: 'employee.updated',
          entityType: 'employee',
          entityId: membershipId,
          summary: `Updated ${fullName(after.user)}${changes.role ? ` (role → ${after.role.name})` : ''}`,
          changes,
        });
      }
      return this.detail(tx, after);
    });
  }

  private async assertNoReportingCycle(tx: Tx, tenantId: string, membershipId: string, managerId: string) {
    let current: string | null = managerId;
    for (let depth = 0; current && depth < 50; depth++) {
      const row: { reportingManagerId: string | null } | null = await tx.employeeProfile.findFirst({
        where: { tenantId, membershipId: current },
        select: { reportingManagerId: true },
      });
      current = row?.reportingManagerId ?? null;
      if (current === membershipId) {
        throw badRequest('This would create a reporting loop', 'VALIDATION_ERROR', [{ path: 'reportingManagerId', message: 'Creates a reporting loop' }]);
      }
    }
  }

  deactivate(membershipId: string, input: DeactivateData): Promise<EmployeeDetailDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const m = await this.load(tx, membershipId);
      if (m.id === auth.membershipId) throw forbidden('You cannot deactivate yourself', 'SELF_DEACTIVATE');
      if (m.isOwner) throw forbidden('The company owner cannot be deactivated', 'OWNER_PROTECTED');
      if (m.status === 'SUSPENDED') return this.detail(tx, m);
      await tx.membership.update({ where: { id: m.id }, data: { status: 'SUSPENDED' } });
      if (m.employee && (input.employmentStatus || input.exitDate !== undefined)) {
        await tx.employeeProfile.update({
          where: { membershipId: m.id },
          data: { employmentStatus: input.employmentStatus, exitDate: toDate(input.exitDate) },
        });
      }
      await this.audit.record(tx, {
        action: 'employee.deactivated',
        entityType: 'employee',
        entityId: m.id,
        summary: `Deactivated ${fullName(m.user)} — access revoked`,
        changes: { status: { from: m.status, to: 'SUSPENDED' } },
      });
      await this.events.publish(tx, 'member.removed', { membershipId: m.id, userId: m.user.id, email: m.user.email });
      return this.detail(tx, await this.load(tx, m.id));
    });
  }

  reactivate(membershipId: string): Promise<EmployeeDetailDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const m = await this.load(tx, membershipId);
      if (m.status === 'ACTIVE') return this.detail(tx, m);
      if (m.role.key !== 'client') await assertSeatsAvailable(tx, auth.tenantId!);
      await tx.membership.update({ where: { id: m.id }, data: { status: 'ACTIVE' } });
      await this.audit.record(tx, {
        action: 'employee.reactivated',
        entityType: 'employee',
        entityId: m.id,
        summary: `Reactivated ${fullName(m.user)}`,
        changes: { status: { from: m.status, to: 'ACTIVE' } },
      });
      await this.events.publish(tx, 'member.joined', { membershipId: m.id, userId: m.user.id, email: m.user.email, reactivated: true });
      return this.detail(tx, await this.load(tx, m.id));
    });
  }
}

function pick<T extends object>(obj: T, keys: string[]): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => keys.includes(k))) as Partial<T>;
}
