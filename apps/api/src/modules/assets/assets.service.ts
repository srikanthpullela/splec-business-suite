import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ASSET_WARRANTY_WARNING_DAYS,
  assetTag,
  enumLabel,
  type AssetAssignmentDto,
  type AssetDetailDto,
  type AssetDto,
  type AssetListQuery,
  type AssetStatus,
  type AssetSummaryDto,
  type AssignAssetInput,
  type CreateAssetInput,
  type Paginated,
  type ReturnAssetInput,
  type UpdateAssetInput,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money, toDate } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { attachmentListSelect, attachmentOrder, linkPendingAttachments, toAttachmentDto } from '../attachments/attachment-links';
import { todayInTz } from '../insights/insights.helpers';

const DAY_MS = 86_400_000;
const SORTABLE = ['number', 'name', 'category', 'status', 'purchaseDate', 'purchaseCost', 'warrantyUntil', 'createdAt'] as const;
/** Assets the company still has (for value and warranty counts). */
const OWNED: AssetStatus[] = ['IN_STOCK', 'ASSIGNED', 'IN_REPAIR'];
const UNAVAILABLE = new Set<AssetStatus>(['RETIRED', 'LOST']);

const dbDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const addDays = (iso: string, days: number) => new Date(dbDate(iso).getTime() + days * DAY_MS);

const listInclude = {
  assignedTo: { include: memberInclude },
  _count: { select: { attachments: true } },
} satisfies Prisma.AssetInclude;
type AssetRow = Prisma.AssetGetPayload<{ include: typeof listInclude }>;

const detailInclude = {
  ...listInclude,
  createdBy: { include: memberInclude },
  assignments: {
    include: { member: { include: memberInclude }, assignedBy: { include: memberInclude }, returnedBy: { include: memberInclude } },
    orderBy: [{ assignedOn: 'desc' }, { createdAt: 'desc' }],
  },
  attachments: { select: attachmentListSelect, orderBy: attachmentOrder },
} satisfies Prisma.AssetInclude;
type AssetDetailRow = Prisma.AssetGetPayload<{ include: typeof detailInclude }>;

function toAssetDto(a: AssetRow): AssetDto {
  return {
    id: a.id,
    number: a.number,
    tag: assetTag(a.number),
    name: a.name,
    category: a.category,
    status: a.status,
    brand: a.brand,
    model: a.model,
    serialNumber: a.serialNumber,
    location: a.location,
    purchaseDate: dateOnly(a.purchaseDate),
    purchaseCost: money(a.purchaseCost),
    currency: a.currency,
    vendor: a.vendor,
    warrantyUntil: dateOnly(a.warrantyUntil),
    notes: a.notes,
    assignedTo: toMemberRef(a.assignedTo),
    assignedOn: dateOnly(a.assignedOn),
    fileCount: a._count.attachments,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

function toAssignmentDto(r: AssetDetailRow['assignments'][number]): AssetAssignmentDto {
  return {
    id: r.id,
    member: toMemberRef(r.member),
    assignedOn: dateOnly(r.assignedOn)!,
    returnedOn: dateOnly(r.returnedOn),
    note: r.note,
    returnNote: r.returnNote,
    assignedBy: toMemberRef(r.assignedBy),
    returnedBy: toMemberRef(r.returnedBy),
  };
}

const describe = (a: { number: number; name: string }) => `${assetTag(a.number)} '${a.name}'`;

/** Company equipment: who has what, since when, and what it cost. Owners and admins by default. */
@Injectable()
export class AssetsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  list(q: AssetListQuery): Promise<Paginated<AssetDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const where = await this.where(tx, auth.tenantId!, q);
      const [rows, total] = await Promise.all([
        tx.asset.findMany({ where, include: listInclude, orderBy: [orderBy(q.sort, SORTABLE, { number: 'desc' }), { id: 'asc' }], ...pageArgs(q) }),
        tx.asset.count({ where }),
      ]);
      return paginated(rows.map(toAssetDto), total, q);
    });
  }

  summary(): Promise<AssetSummaryDto> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) => {
      const { currency, today } = await this.company(tx, tenantId);
      const owned = { tenantId, status: { in: OWNED } };
      const [byStatus, byCategory, value, warrantyExpiring, warrantyExpired] = await Promise.all([
        tx.asset.groupBy({ by: ['status'], where: { tenantId }, _count: { _all: true } }),
        tx.asset.groupBy({ by: ['category'], where: { tenantId }, _count: { _all: true } }),
        tx.asset.aggregate({ where: { ...owned, currency }, _sum: { purchaseCost: true } }),
        tx.asset.count({ where: { ...owned, warrantyUntil: { gte: dbDate(today), lte: addDays(today, ASSET_WARRANTY_WARNING_DAYS) } } }),
        tx.asset.count({ where: { ...owned, warrantyUntil: { lt: dbDate(today) } } }),
      ]);
      return {
        total: byStatus.reduce((n, g) => n + g._count._all, 0),
        byStatus: byStatus.map((g) => ({ status: g.status, count: g._count._all })),
        byCategory: byCategory.map((g) => ({ category: g.category, count: g._count._all })).sort((a, b) => b.count - a.count),
        currency,
        value: money(value._sum.purchaseCost ?? 0)!,
        warrantyExpiring,
        warrantyExpired,
      };
    });
  }

  get(id: string): Promise<AssetDetailDto> {
    const auth = requireAuth();
    return this.db.tenant((tx) => this.detail(tx, auth, id));
  }

  create(input: CreateAssetInput): Promise<AssetDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      // The row lock taken by this UPDATE serialises concurrent creates; numbers are never reused.
      const profile = await tx.companyProfile.update({
        where: { tenantId },
        data: { assetNextNumber: { increment: 1 } },
        select: { assetNextNumber: true, currency: true, timezone: true },
      });
      const holder = input.assignedToId ? await this.staffMember(tx, tenantId, input.assignedToId, 'assignedToId') : null;
      const today = todayInTz(profile.timezone || 'Asia/Kolkata');
      const row = await tx.asset.create({
        data: {
          tenantId,
          number: profile.assetNextNumber - 1,
          name: input.name,
          category: input.category,
          status: holder ? 'ASSIGNED' : (input.status ?? 'IN_STOCK'),
          brand: input.brand ?? null,
          model: input.model ?? null,
          serialNumber: input.serialNumber ?? null,
          location: input.location ?? null,
          purchaseDate: toDate(input.purchaseDate) ?? null,
          purchaseCost: input.purchaseCost != null ? new Prisma.Decimal(String(input.purchaseCost)) : null,
          currency: input.currency ?? profile.currency ?? 'INR',
          vendor: input.vendor ?? null,
          warrantyUntil: toDate(input.warrantyUntil) ?? null,
          notes: input.notes ?? null,
          assignedToId: holder?.id ?? null,
          assignedOn: holder ? dbDate(today) : null,
          createdById: auth.membershipId,
        },
      });
      if (holder) {
        await tx.assetAssignment.create({ data: { tenantId, assetId: row.id, membershipId: holder.id, assignedOn: dbDate(today), assignedById: auth.membershipId } });
      }
      await linkPendingAttachments(tx, auth, input.attachmentIds, { assetId: row.id });
      await this.audit.record(tx, {
        action: 'asset.created',
        entityType: 'asset',
        entityId: row.id,
        summary: `Added asset ${describe(row)}${holder ? ` and gave it to ${toMemberRef(holder)!.name}` : ''}`,
      });
      return this.detail(tx, auth, row.id);
    });
  }

  update(id: string, input: UpdateAssetInput): Promise<AssetDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = assertFound(await tx.asset.findFirst({ where: { id, tenantId } }), 'Asset');
      if (input.status !== undefined && input.status !== before.status && before.status === 'ASSIGNED') {
        throw conflict('Someone has this asset. Mark it as returned to change its status.', 'ASSET_ASSIGNED');
      }
      const data: Prisma.AssetUncheckedUpdateInput = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.category !== undefined && { category: input.category }),
        ...(input.status !== undefined && { status: input.status }),
        ...(input.brand !== undefined && { brand: input.brand }),
        ...(input.model !== undefined && { model: input.model }),
        ...(input.serialNumber !== undefined && { serialNumber: input.serialNumber }),
        ...(input.location !== undefined && { location: input.location }),
        ...(input.purchaseDate !== undefined && { purchaseDate: toDate(input.purchaseDate) }),
        ...(input.purchaseCost !== undefined && { purchaseCost: input.purchaseCost === null ? null : new Prisma.Decimal(String(input.purchaseCost)) }),
        ...(input.currency !== undefined && { currency: input.currency }),
        ...(input.vendor !== undefined && { vendor: input.vendor }),
        ...(input.warrantyUntil !== undefined && { warrantyUntil: toDate(input.warrantyUntil) }),
        ...(input.notes !== undefined && { notes: input.notes }),
      };
      const changes = AuditService.diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      const row = await tx.asset.update({ where: { id }, data });
      if (Object.keys(changes).length) {
        await this.audit.record(tx, {
          action: 'asset.updated',
          entityType: 'asset',
          entityId: id,
          summary: `Updated asset ${describe(row)}`,
          changes: changes as Prisma.InputJsonValue,
        });
      }
      return this.detail(tx, auth, id);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const row = assertFound(await tx.asset.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Asset');
      await tx.asset.delete({ where: { id } });
      await this.audit.record(tx, { action: 'asset.deleted', entityType: 'asset', entityId: id, summary: `Deleted asset ${describe(row)}` });
    });
  }

  /** Gives the asset to a team member, ending the current holder's assignment (a handover). */
  assign(id: string, input: AssignAssetInput): Promise<AssetDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const asset = assertFound(await tx.asset.findFirst({ where: { id, tenantId }, include: { assignedTo: { include: memberInclude } } }), 'Asset');
      if (UNAVAILABLE.has(asset.status)) {
        throw conflict(`This asset is marked ${enumLabel(asset.status).toLowerCase()}. Put it back in stock before giving it to someone.`, 'ASSET_UNAVAILABLE');
      }
      if (asset.assignedToId === input.membershipId) throw conflict('They already have this asset', 'ALREADY_ASSIGNED');
      const member = await this.staffMember(tx, tenantId, input.membershipId, 'membershipId');
      const on = input.assignedOn ?? (await this.company(tx, tenantId)).today;
      const open = await tx.assetAssignment.findFirst({ where: { tenantId, assetId: id, returnedOn: null }, orderBy: { assignedOn: 'desc' } });
      const name = toMemberRef(member)!.name;
      if (open) {
        this.assertNotBefore(on, open.assignedOn, 'assignedOn', 'The handover');
        await tx.assetAssignment.update({ where: { id: open.id }, data: { returnedOn: dbDate(on), returnedById: auth.membershipId, returnNote: `Handed over to ${name}` } });
      }
      await tx.assetAssignment.create({
        data: { tenantId, assetId: id, membershipId: member.id, assignedOn: dbDate(on), note: input.note ?? null, assignedById: auth.membershipId },
      });
      const row = await tx.asset.update({ where: { id }, data: { status: 'ASSIGNED', assignedToId: member.id, assignedOn: dbDate(on) } });
      const from = toMemberRef(asset.assignedTo)?.name;
      await this.audit.record(tx, {
        action: 'asset.assigned',
        entityType: 'asset',
        entityId: id,
        summary: `Gave ${describe(row)} to ${name}${from ? ` (from ${from})` : ''}`,
      });
      return this.detail(tx, auth, id);
    });
  }

  /** Records that the holder gave the asset back, and where it goes next (stock, repair, retired, lost). */
  return(id: string, input: ReturnAssetInput): Promise<AssetDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const asset = assertFound(await tx.asset.findFirst({ where: { id, tenantId }, include: { assignedTo: { include: memberInclude } } }), 'Asset');
      if (!asset.assignedToId) throw conflict('Nobody has this asset at the moment', 'NOT_ASSIGNED');
      const on = input.returnedOn ?? (await this.company(tx, tenantId)).today;
      const open = await tx.assetAssignment.findFirst({ where: { tenantId, assetId: id, returnedOn: null }, orderBy: { assignedOn: 'desc' } });
      if (open) {
        this.assertNotBefore(on, open.assignedOn, 'returnedOn', 'The return');
        await tx.assetAssignment.update({ where: { id: open.id }, data: { returnedOn: dbDate(on), returnedById: auth.membershipId, returnNote: input.note ?? null } });
      }
      const row = await tx.asset.update({ where: { id }, data: { status: input.status, assignedToId: null, assignedOn: null } });
      const holder = toMemberRef(asset.assignedTo)?.name ?? 'A former member';
      await this.audit.record(tx, {
        action: 'asset.returned',
        entityType: 'asset',
        entityId: id,
        summary: `${holder} returned ${describe(row)}${input.status !== 'IN_STOCK' ? ` (now ${enumLabel(input.status).toLowerCase()})` : ''}`,
      });
      return this.detail(tx, auth, id);
    });
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private async detail(tx: Tx, auth: AuthContext, id: string): Promise<AssetDetailDto> {
    const row = assertFound(await tx.asset.findFirst({ where: { id, tenantId: auth.tenantId! }, include: detailInclude }), 'Asset');
    const manage = auth.permissions.has('assets.manage');
    return {
      ...toAssetDto(row),
      createdBy: toMemberRef(row.createdBy),
      assignments: row.assignments.map(toAssignmentDto),
      attachments: row.attachments.map((a) => toAttachmentDto(auth, a, { manage })),
    };
  }

  private async company(tx: Tx, tenantId: string) {
    const profile = await tx.companyProfile.findUnique({ where: { tenantId }, select: { currency: true, timezone: true } });
    return { currency: profile?.currency ?? 'INR', today: todayInTz(profile?.timezone || 'Asia/Kolkata') };
  }

  /** Assets go to staff: active members who aren't client-portal users. */
  private async staffMember(tx: Tx, tenantId: string, membershipId: string, field: string) {
    const m = await tx.membership.findFirst({ where: { id: membershipId, tenantId, status: 'ACTIVE', role: { key: { not: 'client' } } }, include: memberInclude });
    if (!m) {
      throw new BadRequestException({
        message: 'Choose an active member of your team',
        code: 'INVALID_MEMBER',
        details: [{ path: field, message: 'Not an active member of this company' }],
      });
    }
    return m;
  }

  private assertNotBefore(on: string, since: Date, field: string, what: string) {
    const start = dateOnly(since)!;
    if (on < start) {
      throw new BadRequestException({
        message: `${what} can't be before ${start}, when the current holder got it`,
        code: 'INVALID_DATE',
        details: [{ path: field, message: `On or after ${start}` }],
      });
    }
  }

  private async where(tx: Tx, tenantId: string, q: AssetListQuery): Promise<Prisma.AssetWhereInput> {
    const and: Prisma.AssetWhereInput[] = [{ tenantId }];
    if (q.q) {
      const contains = { contains: q.q, mode: 'insensitive' as const };
      const tag = /^(?:AST-?)?0*(\d{1,9})$/i.exec(q.q.trim());
      and.push({
        OR: [
          { name: contains },
          { brand: contains },
          { model: contains },
          { serialNumber: contains },
          { location: contains },
          { vendor: contains },
          { assignedTo: { user: { OR: [{ firstName: contains }, { lastName: contains }, { email: contains }] } } },
          ...(tag ? [{ number: Number(tag[1]) }] : []),
        ],
      });
    }
    if (q.category?.length) and.push({ category: { in: q.category } });
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.assignedToId) and.push({ assignedToId: q.assignedToId === 'none' ? null : q.assignedToId });
    if (q.warranty) {
      const { today } = await this.company(tx, tenantId);
      and.push({ status: { in: OWNED } });
      and.push({
        warrantyUntil: q.warranty === 'expired' ? { lt: dbDate(today) } : { gte: dbDate(today), lte: addDays(today, ASSET_WARRANTY_WARNING_DAYS) },
      });
    }
    return { AND: and };
  }
}
