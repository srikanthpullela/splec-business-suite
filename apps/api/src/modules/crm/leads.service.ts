import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  LEAD_SORT_FIELDS,
  type ConvertLeadInput,
  type ConvertLeadResultDto,
  type CreateLeadInput,
  type CrmActivityDto,
  type CrmActivityInput,
  type CrmActivityListQuery,
  type DuplicateClientDto,
  type LeadBoardDto,
  type LeadBoardQuery,
  type LeadDetailDto,
  type LeadDto,
  type LeadListQuery,
  type MoveLeadInput,
  type Paginated,
  type UpdateLeadInput,
} from '@splec/shared';
import { can, requireAuth } from '../../core/auth/auth.decorators';
import { AuditService } from '../../core/audit/audit.service';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { toDate } from '../../common/serialize';
import { ClientsService } from './clients.service';
import { activityInclude, leadInclude, toActivityDto, toLeadDto, type LeadRow } from './crm.mappers';
import { assertActiveMember, loadStage } from './crm.refs';
import { POSITION_GAP, defaultLeadTitle, normaliseName, positionBetween } from './crm.utils';
import { PipelineService } from './pipeline.service';

const BOARD_STAGE_CAP = 200;
const FOLLOW_UP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class LeadsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly pipeline: PipelineService,
    private readonly clients: ClientsService,
  ) {}

  /** Shared filter logic for list, board and analytics. */
  buildWhere(tenantId: string, membershipId: string | null, q: LeadBoardQuery): Prisma.LeadWhereInput {
    const and: Prisma.LeadWhereInput[] = [{ tenantId, deletedAt: null }];
    if (q.q) {
      const contains = { contains: q.q, mode: 'insensitive' as const };
      and.push({ OR: [{ contactName: contains }, { companyName: contains }, { email: contains }, { title: contains }] });
    }
    if (q.stageId) and.push({ stageId: q.stageId });
    if (q.stageType) and.push({ stage: { type: q.stageType } });
    if (q.assignedToId) and.push({ assignedToId: q.assignedToId === 'me' ? (membershipId ?? '00000000-0000-0000-0000-000000000000') : q.assignedToId });
    if (q.source) and.push({ source: q.source });
    if (q.followUpDue === true) {
      and.push({ followUpAt: { not: null, lte: new Date(Date.now() + FOLLOW_UP_WINDOW_MS) }, stage: { type: 'OPEN' } });
    } else if (q.followUpDue === false) {
      and.push({ OR: [{ followUpAt: null }, { followUpAt: { gt: new Date(Date.now() + FOLLOW_UP_WINDOW_MS) } }] });
    }
    return { AND: and };
  }

  list(q: LeadListQuery): Promise<Paginated<LeadDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const where = this.buildWhere(auth.tenantId!, auth.membershipId, q);
      const [rows, total] = await Promise.all([
        tx.lead.findMany({
          where,
          include: leadInclude,
          orderBy: [orderBy(q.sort, LEAD_SORT_FIELDS, { createdAt: 'desc' }), { id: 'asc' }],
          ...pageArgs(q),
        }),
        tx.lead.count({ where }),
      ]);
      return paginated(rows.map(toLeadDto), total, q);
    });
  }

  board(q: LeadBoardQuery): Promise<LeadBoardDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const where = this.buildWhere(auth.tenantId!, auth.membershipId, q);
      const stages = await this.pipeline.listInTx(tx, auth.tenantId!, where);
      const visible = q.stageId ? stages.filter((s) => s.id === q.stageId) : q.stageType ? stages.filter((s) => s.type === q.stageType) : stages;
      const out = [];
      for (const stage of visible) {
        const leads = await tx.lead.findMany({
          where: { AND: [where, { stageId: stage.id }] },
          include: leadInclude,
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          take: BOARD_STAGE_CAP,
        });
        out.push({ ...stage, leads: leads.map(toLeadDto) });
      }
      return { stages: out };
    });
  }

  create(input: CreateLeadInput): Promise<LeadDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const stage = input.stageId
        ? await loadStage(tx, tenantId, input.stageId)
        : await tx.pipelineStage.findFirst({ where: { tenantId, type: 'OPEN' }, orderBy: { position: 'asc' } });
      if (!stage) throw new BadRequestException({ message: 'Your pipeline has no open stage', code: 'NO_OPEN_STAGE' });
      if (input.assignedToId) await assertActiveMember(tx, tenantId, input.assignedToId);
      const now = new Date();
      const lead = await tx.lead.create({
        data: {
          tenantId,
          title: input.title?.trim() || defaultLeadTitle(input),
          contactName: input.contactName,
          companyName: input.companyName ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          source: input.source,
          interestedServices: dedupe(input.interestedServices),
          budget: input.budget ?? null,
          currency: input.currency,
          expectedTimeline: input.expectedTimeline ?? null,
          requirements: input.requirements ?? null,
          stageId: stage.id,
          position: await this.endPosition(tx, tenantId, stage.id),
          assignedToId: input.assignedToId ?? null,
          followUpAt: toDate(input.followUpAt) ?? null,
          tags: dedupe(input.tags),
          wonAt: stage.type === 'WON' ? now : null,
          lostAt: stage.type === 'LOST' ? now : null,
          createdById: auth.membershipId,
        },
        include: leadInclude,
      });
      await this.audit.record(tx, { action: 'lead.created', entityType: 'lead', entityId: lead.id, summary: `Created lead ${lead.title}` });
      await this.events.publish(tx, 'lead.created', {
        leadId: lead.id,
        title: lead.title,
        source: lead.source,
        stageId: stage.id,
        assignedToId: lead.assignedToId,
      });
      return toLeadDto(lead);
    });
  }

  get(id: string): Promise<LeadDetailDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const lead = await this.load(tx, auth.tenantId!, id);
      const [activitiesCount, client] = await Promise.all([
        tx.crmActivity.count({ where: { tenantId: auth.tenantId!, leadId: id } }),
        lead.convertedClientId
          ? tx.client.findFirst({ where: { id: lead.convertedClientId, tenantId: auth.tenantId!, deletedAt: null }, select: { id: true, name: true } })
          : null,
      ]);
      return { ...toLeadDto(lead), activitiesCount, convertedClient: client };
    });
  }

  update(id: string, input: UpdateLeadInput): Promise<LeadDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = await this.load(tx, tenantId, id);
      if (input.assignedToId) await assertActiveMember(tx, tenantId, input.assignedToId);
      const data: Prisma.LeadUncheckedUpdateInput = {};
      if (input.title !== undefined) data.title = input.title;
      if (input.contactName !== undefined) data.contactName = input.contactName;
      if (input.companyName !== undefined) data.companyName = input.companyName;
      if (input.email !== undefined) data.email = input.email;
      if (input.phone !== undefined) data.phone = input.phone;
      if (input.source !== undefined) data.source = input.source;
      if (input.interestedServices !== undefined) data.interestedServices = dedupe(input.interestedServices);
      if (input.budget !== undefined) data.budget = input.budget;
      if (input.currency !== undefined) data.currency = input.currency;
      if (input.expectedTimeline !== undefined) data.expectedTimeline = input.expectedTimeline;
      if (input.requirements !== undefined) data.requirements = input.requirements;
      if (input.assignedToId !== undefined) data.assignedToId = input.assignedToId;
      if (input.followUpAt !== undefined) data.followUpAt = toDate(input.followUpAt);
      if (input.tags !== undefined) data.tags = dedupe(input.tags);
      const lead = await tx.lead.update({ where: { id }, data, include: leadInclude });
      const changes = AuditService.diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (Object.keys(changes).length) {
        await this.audit.record(tx, { action: 'lead.updated', entityType: 'lead', entityId: id, summary: `Updated lead ${lead.title}`, changes: changes as Prisma.InputJsonValue });
      }
      return toLeadDto(lead);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const lead = await this.load(tx, auth.tenantId!, id);
      await tx.lead.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(tx, { action: 'lead.deleted', entityType: 'lead', entityId: id, summary: `Deleted lead ${lead.title}` });
    });
  }

  move(id: string, input: MoveLeadInput): Promise<LeadDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const lead = await this.load(tx, tenantId, id);
      const target = await loadStage(tx, tenantId, input.stageId);
      const stageChanged = target.id !== lead.stageId;
      if (stageChanged && target.type === 'LOST' && !input.lostReason) {
        throw new BadRequestException({
          message: 'Please give a reason for losing this lead',
          code: 'LOST_REASON_REQUIRED',
          details: [{ path: 'lostReason', message: 'Required when moving to a lost stage' }],
        });
      }
      const position = await this.positionAt(tx, tenantId, target.id, id, input.position);
      const data: Prisma.LeadUncheckedUpdateInput = { stageId: target.id, position };
      if (stageChanged) {
        const now = new Date();
        data.wonAt = target.type === 'WON' ? (lead.stage.type === 'WON' && lead.wonAt ? lead.wonAt : now) : null;
        data.lostAt = target.type === 'LOST' ? (lead.stage.type === 'LOST' && lead.lostAt ? lead.lostAt : now) : null;
        data.lostReason = target.type === 'LOST' ? input.lostReason : null;
      } else if (target.type === 'LOST' && input.lostReason) {
        data.lostReason = input.lostReason;
      }
      const updated = await tx.lead.update({ where: { id }, data, include: leadInclude });
      if (stageChanged) await this.logStageChange(tx, lead, updated, input.lostReason ?? null);
      return toLeadDto(updated);
    });
  }

  convert(id: string, input: ConvertLeadInput): Promise<ConvertLeadResultDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const lead = await this.load(tx, tenantId, id);
      if (lead.convertedClientId) throw conflict('This lead has already been converted to a client', 'ALREADY_CONVERTED');
      const wonStage = assertFound(
        await tx.pipelineStage.findFirst({ where: { tenantId, type: 'WON' }, orderBy: { position: 'asc' } }),
        'Won stage',
      );

      let clientId: string;
      let clientName: string;
      const linkedExisting = Boolean(input.existingClientId);
      if (input.existingClientId) {
        const existing = assertFound(
          await tx.client.findFirst({ where: { id: input.existingClientId, tenantId, deletedAt: null } }),
          'Client',
        );
        clientId = existing.id;
        clientName = existing.name;
        const contacts = await tx.clientContact.findMany({ where: { tenantId, clientId } });
        const alreadyKnown = contacts.some(
          (c) => (lead.email && c.email?.toLowerCase() === lead.email.toLowerCase()) || normaliseName(c.name) === normaliseName(lead.contactName),
        );
        if (!alreadyKnown) {
          await tx.clientContact.create({
            data: { tenantId, clientId, name: lead.contactName, email: lead.email, phone: lead.phone, isPrimary: contacts.length === 0 },
          });
        }
      } else {
        if (!can('clients.create')) throw forbidden('You need permission to create clients to convert this lead');
        const duplicates = await this.findDuplicates(tx, tenantId, lead);
        if (duplicates.length && !input.createNew) {
          throw new ConflictException({
            message: 'A client with the same email or name already exists. Link the lead to it or confirm creating a new client.',
            code: 'DUPLICATE_CLIENT',
            details: duplicates,
          });
        }
        const isCompany = Boolean(lead.companyName);
        const client = await tx.client.create({
          data: {
            tenantId,
            name: lead.companyName || lead.contactName,
            type: isCompany ? 'COMPANY' : 'INDIVIDUAL',
            email: lead.email,
            phone: lead.phone,
            currency: lead.currency,
            source: lead.source,
            ownerId: lead.assignedToId,
            notes: lead.requirements,
            convertedFromLeadId: lead.id,
            createdById: auth.membershipId,
          },
        });
        clientId = client.id;
        clientName = client.name;
        await tx.clientContact.create({
          data: { tenantId, clientId, name: lead.contactName, email: lead.email, phone: lead.phone, isPrimary: true },
        });
        await this.audit.record(tx, { action: 'client.created', entityType: 'client', entityId: client.id, summary: `Created client ${client.name} from lead ${lead.title}` });
        await this.events.publish(tx, 'client.created', { clientId: client.id, name: client.name, fromLeadId: lead.id });
      }

      const stageChanged = lead.stageId !== wonStage.id && lead.stage.type !== 'WON';
      const updated = await tx.lead.update({
        where: { id },
        data: {
          convertedClientId: clientId,
          ...(stageChanged ? { stageId: wonStage.id, position: await this.endPosition(tx, tenantId, wonStage.id) } : {}),
          wonAt: lead.wonAt ?? new Date(),
          lostAt: null,
          lostReason: null,
        },
        include: leadInclude,
      });
      if (stageChanged) await this.logStageChange(tx, lead, updated, null);
      await tx.crmActivity.create({
        data: {
          tenantId,
          leadId: id,
          clientId,
          type: 'NOTE',
          content: linkedExisting ? `Lead "${lead.title}" won and linked to existing client ${clientName}` : `Lead "${lead.title}" converted into client ${clientName}`,
          authorId: auth.membershipId,
        },
      });
      await this.audit.record(tx, {
        action: 'lead.converted',
        entityType: 'lead',
        entityId: id,
        summary: `${linkedExisting ? 'Linked' : 'Converted'} lead ${lead.title} to client ${clientName}`,
        changes: { clientId, linkedExisting },
      });
      await this.events.publish(tx, 'lead.converted', { leadId: id, clientId, linkedExisting });
      const client = await this.clients.getDtoInTx(tx, tenantId, clientId);
      return { client, lead: toLeadDto(updated), linkedExisting };
    });
  }

  duplicates(id: string): Promise<DuplicateClientDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => this.findDuplicates(tx, auth.tenantId!, await this.load(tx, auth.tenantId!, id)));
  }

  listActivities(id: string, q: CrmActivityListQuery): Promise<Paginated<CrmActivityDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.load(tx, auth.tenantId!, id);
      const where: Prisma.CrmActivityWhereInput = { tenantId: auth.tenantId!, leadId: id };
      const [rows, total] = await Promise.all([
        tx.crmActivity.findMany({ where, include: activityInclude, orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }], ...pageArgs(q) }),
        tx.crmActivity.count({ where }),
      ]);
      return paginated(rows.map(toActivityDto), total, q);
    });
  }

  addActivity(id: string, input: CrmActivityInput): Promise<CrmActivityDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const lead = await this.load(tx, auth.tenantId!, id);
      const activity = await tx.crmActivity.create({
        data: {
          tenantId: auth.tenantId!,
          leadId: lead.id,
          type: input.type,
          content: input.content,
          occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
          authorId: auth.membershipId,
        },
        include: activityInclude,
      });
      return toActivityDto(activity);
    });
  }

  // ───────────── helpers ─────────────

  private async load(tx: Tx, tenantId: string, id: string): Promise<LeadRow> {
    return assertFound(await tx.lead.findFirst({ where: { id, tenantId, deletedAt: null }, include: leadInclude }), 'Lead');
  }

  private async endPosition(tx: Tx, tenantId: string, stageId: string): Promise<number> {
    const agg = await tx.lead.aggregate({ where: { tenantId, stageId, deletedAt: null }, _max: { position: true } });
    return (agg._max.position ?? 0) + POSITION_GAP;
  }

  /** Fractional position for inserting `leadId` at `index` within a stage (renumbers the column if needed). */
  private async positionAt(tx: Tx, tenantId: string, stageId: string, leadId: string, index: number | undefined): Promise<number> {
    const siblings = await tx.lead.findMany({
      where: { tenantId, stageId, deletedAt: null, id: { not: leadId } },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, position: true },
    });
    const at = Math.min(index ?? siblings.length, siblings.length);
    const pos = positionBetween(siblings[at - 1]?.position, siblings[at]?.position);
    if (pos !== null) return pos;
    for (const [i, s] of siblings.entries()) {
      const next = (i < at ? i + 1 : i + 2) * POSITION_GAP;
      if (s.position !== next) await tx.lead.update({ where: { id: s.id }, data: { position: next } });
    }
    return (at + 1) * POSITION_GAP;
  }

  private async logStageChange(tx: Tx, before: LeadRow, after: LeadRow, lostReason: string | null) {
    const auth = requireAuth();
    const content = `Moved from ${before.stage.name} to ${after.stage.name}${lostReason ? ` — reason: ${lostReason}` : ''}`;
    await tx.crmActivity.create({
      data: { tenantId: auth.tenantId!, leadId: after.id, type: 'STAGE_CHANGE', content, authorId: auth.membershipId },
    });
    await this.audit.record(tx, {
      action: 'lead.stage_changed',
      entityType: 'lead',
      entityId: after.id,
      summary: `${after.title}: ${content}`,
      changes: { stageId: { from: before.stageId, to: after.stageId }, ...(lostReason ? { lostReason } : {}) },
    });
    await this.events.publish(tx, 'lead.stage_changed', {
      leadId: after.id,
      fromStageId: before.stageId,
      toStageId: after.stageId,
      toStageType: after.stage.type,
      lostReason,
    });
  }

  private async findDuplicates(tx: Tx, tenantId: string, lead: LeadRow): Promise<DuplicateClientDto[]> {
    const names = [...new Set([lead.companyName, lead.contactName].filter((n): n is string => Boolean(n?.trim())).map((n) => n.trim()))];
    const or: Prisma.ClientWhereInput[] = names.map((n) => ({ name: { equals: n, mode: 'insensitive' } }));
    if (lead.email) or.push({ email: { equals: lead.email, mode: 'insensitive' } });
    if (!or.length) return [];
    const rows = await tx.client.findMany({
      where: { tenantId, deletedAt: null, OR: or },
      select: { id: true, name: true, type: true, email: true, phone: true },
      orderBy: { name: 'asc' },
      take: 10,
    });
    const nameSet = new Set(names.map(normaliseName));
    return rows.map((c) => {
      const matchedOn: ('email' | 'name')[] = [];
      if (lead.email && c.email?.toLowerCase() === lead.email.toLowerCase()) matchedOn.push('email');
      if (nameSet.has(normaliseName(c.name))) matchedOn.push('name');
      return { ...c, matchedOn };
    });
  }
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const k = v.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
