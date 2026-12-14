import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, type Branch, type CompanyProfile } from '@prisma/client';
import {
  gstStateName,
  type BranchDto,
  type CompanyProfileDto,
  type DepartmentDto,
  type UpdateCompanyProfile,
} from '@splec/shared';
import type { z } from 'zod';
import type { branchSchema, departmentSchema, updateBranchSchema, updateDepartmentSchema } from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { badRequest, changesOf } from './people.util';

type DepartmentData = z.output<typeof departmentSchema>;
type UpdateDepartmentData = z.output<typeof updateDepartmentSchema>;
type BranchData = z.output<typeof branchSchema>;
type UpdateBranchData = z.output<typeof updateBranchSchema>;

function toProfileDto(p: CompanyProfile, slug: string): CompanyProfileDto {
  return {
    tenantId: p.tenantId,
    slug,
    displayName: p.displayName,
    legalName: p.legalName,
    logoUrl: p.logoUrl,
    email: p.email,
    phone: p.phone,
    website: p.website,
    businessType: p.businessType,
    industry: p.industry,
    registrationNumber: p.registrationNumber,
    gstin: p.gstin,
    pan: p.pan,
    addressLine1: p.addressLine1,
    addressLine2: p.addressLine2,
    city: p.city,
    state: p.state,
    stateCode: p.stateCode,
    postalCode: p.postalCode,
    country: p.country,
    currency: p.currency,
    timezone: p.timezone,
    locale: p.locale,
    fiscalYearStartMonth: p.fiscalYearStartMonth,
    invoicePrefix: p.invoicePrefix,
    invoiceNextNumber: p.invoiceNextNumber,
    quotePrefix: p.quotePrefix,
    brandColor: p.brandColor,
    weeklyDirectorEmailEnabled: p.weeklyDirectorEmailEnabledAt !== null,
    updatedAt: p.updatedAt.toISOString(),
  };
}

function toBranchDto(b: Branch & { _count?: { employees: number } }): BranchDto {
  return {
    id: b.id,
    name: b.name,
    isHeadOffice: b.isHeadOffice,
    addressLine1: b.addressLine1,
    city: b.city,
    state: b.state,
    stateCode: b.stateCode,
    postalCode: b.postalCode,
    country: b.country,
    gstin: b.gstin,
    employeeCount: b._count?.employees ?? 0,
    createdAt: b.createdAt.toISOString(),
  };
}

/** Resolves stateCode/state from an explicit stateCode or the GSTIN prefix (GSTIN wins). */
function resolveState(input: { gstin?: string | null; stateCode?: string | null }) {
  if (input.gstin) {
    const code = input.gstin.slice(0, 2);
    return { stateCode: code, state: gstStateName(code) };
  }
  if (input.stateCode !== undefined) return { stateCode: input.stateCode, state: gstStateName(input.stateCode) };
  return {};
}

function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

@Injectable()
export class CompanyService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  // ───────────── Company profile ─────────────

  getProfile(): Promise<CompanyProfileDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenant = assertFound(await tx.tenant.findUnique({ where: { id: auth.tenantId! } }), 'Company');
      const profile =
        (await tx.companyProfile.findUnique({ where: { tenantId: auth.tenantId! } })) ??
        (await tx.companyProfile.create({ data: { tenantId: auth.tenantId!, displayName: tenant.name } }));
      return toProfileDto(profile, tenant.slug);
    });
  }

  updateProfile(input: UpdateCompanyProfile): Promise<CompanyProfileDto> {
    const auth = requireAuth();
    if (input.weeklyDirectorEmailEnabled !== undefined && !auth.isOwner && auth.roleKey !== 'owner' && auth.roleKey !== 'admin') {
      throw new ForbiddenException('Only a company owner or administrator can change the director email setting');
    }
    return this.db.tenant(async (tx) => {
      const tenant = assertFound(await tx.tenant.findUnique({ where: { id: auth.tenantId! } }), 'Company');
      const before =
        (await tx.companyProfile.findUnique({ where: { tenantId: auth.tenantId! } })) ??
        (await tx.companyProfile.create({ data: { tenantId: auth.tenantId!, displayName: tenant.name } }));

      const { stateCode: _sc, weeklyDirectorEmailEnabled, ...rest } = input;
      const gstin = input.gstin !== undefined ? input.gstin : before.gstin;
      const pan = input.pan !== undefined ? input.pan : before.pan;
      if (gstin && pan && gstin.slice(2, 12) !== pan) {
        throw badRequest('PAN does not match the PAN inside the GSTIN', 'VALIDATION_ERROR', [
          { path: 'pan', message: 'PAN does not match the PAN inside the GSTIN' },
        ]);
      }
      const data: Prisma.CompanyProfileUpdateInput = {
        ...rest,
        ...resolveState({ gstin: input.gstin, stateCode: input.stateCode }),
        ...(weeklyDirectorEmailEnabled === undefined ? {} : {
          weeklyDirectorEmailEnabledAt: weeklyDirectorEmailEnabled ? (before.weeklyDirectorEmailEnabledAt ?? new Date()) : null,
        }),
      };
      const after = await tx.companyProfile.update({ where: { tenantId: auth.tenantId! }, data });
      if (input.displayName && input.displayName !== tenant.name) {
        await tx.tenant.update({ where: { id: tenant.id }, data: { name: input.displayName } });
      }
      const changes = changesOf(before, after);
      if (Object.keys(changes).length) {
        await this.audit.record(tx, {
          action: 'company.updated',
          entityType: 'company',
          entityId: tenant.id,
          summary: `Updated company profile (${Object.keys(changes).join(', ')})`,
          changes,
        });
      }
      return toProfileDto(after, tenant.slug);
    });
  }

  // ───────────── Departments ─────────────

  listDepartments(): Promise<DepartmentDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.department.findMany({
        where: { tenantId: auth.tenantId! },
        include: {
          head: { include: memberInclude },
          _count: { select: { employees: { where: { membership: { status: 'ACTIVE' } } } } },
        },
        orderBy: { name: 'asc' },
      });
      return rows.map((d) => ({
        id: d.id,
        name: d.name,
        code: d.code,
        description: d.description,
        head: toMemberRef(d.head),
        memberCount: d._count.employees,
        createdAt: d.createdAt.toISOString(),
      }));
    });
  }

  private async getDepartmentDto(tx: Tx, id: string): Promise<DepartmentDto> {
    const auth = requireAuth();
    const d = assertFound(
      await tx.department.findFirst({
        where: { id, tenantId: auth.tenantId! },
        include: {
          head: { include: memberInclude },
          _count: { select: { employees: { where: { membership: { status: 'ACTIVE' } } } } },
        },
      }),
      'Department',
    );
    return {
      id: d.id,
      name: d.name,
      code: d.code,
      description: d.description,
      head: toMemberRef(d.head),
      memberCount: d._count.employees,
      createdAt: d.createdAt.toISOString(),
    };
  }

  private async assertMember(tx: Tx, membershipId: string, field: string) {
    const auth = requireAuth();
    const m = await tx.membership.findFirst({ where: { id: membershipId, tenantId: auth.tenantId!, status: 'ACTIVE' } });
    if (!m) throw badRequest('Selected person is not an active member of this company', 'INVALID_REFERENCE', [{ path: field, message: 'Not an active member' }]);
  }

  private async assertDepartmentNameFree(tx: Tx, name: string, exceptId?: string) {
    const auth = requireAuth();
    const existing = await tx.department.findFirst({
      where: { tenantId: auth.tenantId!, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (existing) throw conflict(`A department named "${name}" already exists`, 'DUPLICATE_NAME');
  }

  createDepartment(input: DepartmentData): Promise<DepartmentDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.assertDepartmentNameFree(tx, input.name);
      if (input.headId) await this.assertMember(tx, input.headId, 'headId');
      const d = await tx.department
        .create({
          data: { tenantId: auth.tenantId!, name: input.name, code: input.code ?? null, description: input.description ?? null, headId: input.headId ?? null },
        })
        .catch((err) => {
          if (isUniqueViolation(err)) throw conflict(`A department named "${input.name}" already exists`, 'DUPLICATE_NAME');
          throw err;
        });
      await this.audit.record(tx, { action: 'department.created', entityType: 'department', entityId: d.id, summary: `Created department ${d.name}` });
      return this.getDepartmentDto(tx, d.id);
    });
  }

  updateDepartment(id: string, input: UpdateDepartmentData): Promise<DepartmentDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const before = assertFound(await tx.department.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Department');
      if (input.name) await this.assertDepartmentNameFree(tx, input.name, id);
      if (input.headId) await this.assertMember(tx, input.headId, 'headId');
      const after = await tx.department.update({ where: { id }, data: input });
      await this.audit.record(tx, {
        action: 'department.updated',
        entityType: 'department',
        entityId: id,
        summary: `Updated department ${after.name}`,
        changes: changesOf(before, after),
      });
      return this.getDepartmentDto(tx, id);
    });
  }

  deleteDepartment(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const d = assertFound(await tx.department.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Department');
      await tx.department.delete({ where: { id } });
      await this.audit.record(tx, { action: 'department.deleted', entityType: 'department', entityId: id, summary: `Deleted department ${d.name}` });
    });
  }

  // ───────────── Branches ─────────────

  listBranches(): Promise<BranchDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.branch.findMany({
        where: { tenantId: auth.tenantId! },
        include: { _count: { select: { employees: { where: { membership: { status: 'ACTIVE' } } } } } },
        orderBy: [{ isHeadOffice: 'desc' }, { name: 'asc' }],
      });
      return rows.map(toBranchDto);
    });
  }

  private async assertBranchNameFree(tx: Tx, name: string, exceptId?: string) {
    const auth = requireAuth();
    const existing = await tx.branch.findFirst({
      where: { tenantId: auth.tenantId!, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (existing) throw conflict(`A branch named "${name}" already exists`, 'DUPLICATE_NAME');
  }

  createBranch(input: BranchData): Promise<BranchDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.assertBranchNameFree(tx, input.name);
      const { stateCode: _sc, ...rest } = input;
      if (input.isHeadOffice) await tx.branch.updateMany({ where: { tenantId: auth.tenantId!, isHeadOffice: true }, data: { isHeadOffice: false } });
      const b = await tx.branch.create({ data: { tenantId: auth.tenantId!, ...rest, ...resolveState(input) } });
      await this.audit.record(tx, { action: 'branch.created', entityType: 'branch', entityId: b.id, summary: `Created branch ${b.name}` });
      return toBranchDto(b);
    });
  }

  updateBranch(id: string, input: UpdateBranchData): Promise<BranchDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const before = assertFound(await tx.branch.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Branch');
      if (input.name) await this.assertBranchNameFree(tx, input.name, id);
      const { stateCode: _sc, ...rest } = input;
      if (input.isHeadOffice) {
        await tx.branch.updateMany({ where: { tenantId: auth.tenantId!, isHeadOffice: true, id: { not: id } }, data: { isHeadOffice: false } });
      }
      const after = await tx.branch.update({
        where: { id },
        data: { ...rest, ...resolveState(input) },
        include: { _count: { select: { employees: { where: { membership: { status: 'ACTIVE' } } } } } },
      });
      await this.audit.record(tx, {
        action: 'branch.updated',
        entityType: 'branch',
        entityId: id,
        summary: `Updated branch ${after.name}`,
        changes: changesOf(before, after),
      });
      return toBranchDto(after);
    });
  }

  deleteBranch(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const b = assertFound(await tx.branch.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Branch');
      await tx.branch.delete({ where: { id } });
      await this.audit.record(tx, { action: 'branch.deleted', entityType: 'branch', entityId: id, summary: `Deleted branch ${b.name}` });
    });
  }
}
