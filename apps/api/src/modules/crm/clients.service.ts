import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CLIENT_SORT_FIELDS,
  type ClientContactDto,
  type ClientContactInput,
  type ClientDetailDto,
  type ClientDto,
  type ClientListQuery,
  type CreateClientInput,
  type CrmActivityDto,
  type CrmActivityInput,
  type CrmActivityListQuery,
  type Paginated,
  type UpdateClientContactInput,
  type UpdateClientInput,
} from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { AuditService } from '../../core/audit/audit.service';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { money } from '../../common/serialize';
import { activityInclude, clientInclude, toActivityDto, toClientDto, toContactDto, type ClientAggregates, type ClientRow } from './crm.mappers';
import { assertActiveMember } from './crm.refs';
import { stateCodeFromGstin, stateNameForCode } from './crm.utils';

const OPEN_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] as const;
const BILLED_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'] as const;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class ClientsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  list(q: ClientListQuery): Promise<Paginated<ClientDto>> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const and: Prisma.ClientWhereInput[] = [{ tenantId, deletedAt: null }];
      if (q.q) {
        const contains = { contains: q.q, mode: 'insensitive' as const };
        and.push({ OR: [{ name: contains }, { email: contains }, { phone: contains }, { gstin: contains }] });
      }
      if (q.status) and.push({ status: q.status });
      if (q.type) and.push({ type: q.type });
      if (q.ownerId) and.push({ ownerId: q.ownerId === 'me' ? (auth.membershipId ?? NIL_UUID) : q.ownerId });
      const where: Prisma.ClientWhereInput = { AND: and };
      const [rows, total] = await Promise.all([
        tx.client.findMany({ where, include: clientInclude, orderBy: [orderBy(q.sort, CLIENT_SORT_FIELDS, { name: 'asc' }), { id: 'asc' }], ...pageArgs(q) }),
        tx.client.count({ where }),
      ]);
      const aggs = await this.aggregates(tx, tenantId, rows.map((r) => r.id));
      return paginated(rows.map((r) => toClientDto(r, aggs.get(r.id)!)), total, q);
    });
  }

  create(input: CreateClientInput): Promise<ClientDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      if (input.ownerId) await assertActiveMember(tx, tenantId, input.ownerId, 'ownerId');
      const stateCode = input.stateCode ?? stateCodeFromGstin(input.gstin);
      const client = await tx.client.create({
        data: {
          tenantId,
          name: input.name,
          type: input.type,
          status: input.status,
          email: input.email ?? null,
          phone: input.phone ?? null,
          website: input.website ?? null,
          industry: input.industry ?? null,
          gstin: input.gstin ?? null,
          pan: input.pan ?? (input.gstin ? input.gstin.slice(2, 12) : null),
          addressLine1: input.addressLine1 ?? null,
          addressLine2: input.addressLine2 ?? null,
          city: input.city ?? null,
          state: input.state ?? stateNameForCode(stateCode),
          stateCode,
          postalCode: input.postalCode ?? null,
          country: input.country,
          currency: input.currency,
          paymentTermsDays: input.paymentTermsDays,
          notes: input.notes ?? null,
          ownerId: input.ownerId ?? null,
          source: input.source ?? null,
          createdById: auth.membershipId,
        },
        include: clientInclude,
      });
      await this.audit.record(tx, { action: 'client.created', entityType: 'client', entityId: client.id, summary: `Created client ${client.name}` });
      await this.events.publish(tx, 'client.created', { clientId: client.id, name: client.name });
      return toClientDto(client, { projects: 0, openInvoices: 0, outstanding: 0 });
    });
  }

  get(id: string): Promise<ClientDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const client = await this.load(tx, tenantId, id);
      const [aggs, primary, billed] = await Promise.all([
        this.aggregates(tx, tenantId, [id]),
        tx.clientContact.findFirst({ where: { tenantId, clientId: id }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }),
        tx.invoice.aggregate({
          where: { tenantId, clientId: id, status: { in: [...BILLED_INVOICE_STATUSES] } },
          _sum: { total: true, amountPaid: true },
        }),
      ]);
      const agg = aggs.get(id)!;
      const dto = toClientDto(client, agg);
      return {
        ...dto,
        primaryContact: primary ? toContactDto(primary) : null,
        stats: {
          projects: agg.projects,
          totalInvoiced: money(billed._sum.total) ?? '0.00',
          totalPaid: money(billed._sum.amountPaid) ?? '0.00',
          outstanding: dto.outstanding,
        },
      };
    });
  }

  /** Client DTO inside an existing transaction (used by lead conversion). */
  async getDtoInTx(tx: Tx, tenantId: string, id: string): Promise<ClientDto> {
    const client = await this.load(tx, tenantId, id);
    const aggs = await this.aggregates(tx, tenantId, [id]);
    return toClientDto(client, aggs.get(id)!);
  }

  update(id: string, input: UpdateClientInput): Promise<ClientDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = await this.load(tx, tenantId, id);
      if (input.ownerId) await assertActiveMember(tx, tenantId, input.ownerId, 'ownerId');
      const data: Prisma.ClientUncheckedUpdateInput = {};
      const keys = [
        'name', 'type', 'status', 'email', 'phone', 'website', 'industry', 'gstin', 'pan', 'addressLine1', 'addressLine2',
        'city', 'state', 'stateCode', 'postalCode', 'country', 'currency', 'paymentTermsDays', 'notes', 'ownerId', 'source',
      ] as const;
      for (const key of keys) {
        if (input[key] !== undefined) (data as Record<string, unknown>)[key] = input[key];
      }
      if (input.gstin && input.stateCode === undefined && input.gstin !== before.gstin) {
        const derived = stateCodeFromGstin(input.gstin);
        if (derived) {
          data.stateCode = derived;
          if (input.state === undefined) data.state = stateNameForCode(derived);
        }
      } else if (input.stateCode && input.state === undefined && input.stateCode !== before.stateCode) {
        data.state = stateNameForCode(input.stateCode) ?? before.state;
      }
      const client = await tx.client.update({ where: { id }, data, include: clientInclude });
      const changes = AuditService.diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (Object.keys(changes).length) {
        await this.audit.record(tx, { action: 'client.updated', entityType: 'client', entityId: id, summary: `Updated client ${client.name}`, changes: changes as Prisma.InputJsonValue });
      }
      const aggs = await this.aggregates(tx, tenantId, [id]);
      return toClientDto(client, aggs.get(id)!);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const client = await this.load(tx, tenantId, id);
      const invoices = await tx.invoice.count({ where: { tenantId, clientId: id, status: { not: 'CANCELLED' } } });
      if (invoices) throw conflict(`This client has ${invoices} invoice(s). Cancel them or mark the client inactive instead.`, 'CLIENT_HAS_INVOICES');
      await tx.client.update({ where: { id }, data: { deletedAt: new Date(), status: 'INACTIVE' } });
      await this.audit.record(tx, { action: 'client.deleted', entityType: 'client', entityId: id, summary: `Deleted client ${client.name}` });
    });
  }

  // ───────────── contacts ─────────────

  listContacts(clientId: string): Promise<ClientContactDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      await this.load(tx, auth.tenantId!, clientId);
      const rows = await tx.clientContact.findMany({
        where: { tenantId: auth.tenantId!, clientId },
        orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }],
      });
      return rows.map(toContactDto);
    });
  }

  createContact(clientId: string, input: ClientContactInput): Promise<ClientContactDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const client = await this.load(tx, tenantId, clientId);
      const existing = await tx.clientContact.count({ where: { tenantId, clientId } });
      const isPrimary = input.isPrimary || existing === 0;
      if (isPrimary) await tx.clientContact.updateMany({ where: { tenantId, clientId, isPrimary: true }, data: { isPrimary: false } });
      const contact = await tx.clientContact.create({
        data: {
          tenantId,
          clientId,
          name: input.name,
          email: input.email ?? null,
          phone: input.phone ?? null,
          designation: input.designation ?? null,
          isPrimary,
        },
      });
      await this.audit.record(tx, { action: 'client.contact_added', entityType: 'client', entityId: clientId, summary: `Added contact ${contact.name} to ${client.name}` });
      return toContactDto(contact);
    });
  }

  updateContact(clientId: string, contactId: string, input: UpdateClientContactInput): Promise<ClientContactDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.load(tx, tenantId, clientId);
      const before = assertFound(await tx.clientContact.findFirst({ where: { id: contactId, clientId, tenantId } }), 'Contact');
      if (input.isPrimary === true) {
        await tx.clientContact.updateMany({ where: { tenantId, clientId, isPrimary: true, id: { not: contactId } }, data: { isPrimary: false } });
      }
      const data: Prisma.ClientContactUpdateInput = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.email !== undefined) data.email = input.email;
      if (input.phone !== undefined) data.phone = input.phone;
      if (input.designation !== undefined) data.designation = input.designation;
      if (input.isPrimary !== undefined) data.isPrimary = input.isPrimary;
      const contact = await tx.clientContact.update({ where: { id: contactId }, data });
      const changes = AuditService.diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (Object.keys(changes).length) {
        await this.audit.record(tx, { action: 'client.contact_updated', entityType: 'client', entityId: clientId, summary: `Updated contact ${contact.name}`, changes: changes as Prisma.InputJsonValue });
      }
      return toContactDto(contact);
    });
  }

  removeContact(clientId: string, contactId: string): Promise<void> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.load(tx, tenantId, clientId);
      const contact = assertFound(await tx.clientContact.findFirst({ where: { id: contactId, clientId, tenantId } }), 'Contact');
      await tx.clientContact.delete({ where: { id: contactId } });
      if (contact.isPrimary) {
        const next = await tx.clientContact.findFirst({ where: { tenantId, clientId }, orderBy: { createdAt: 'asc' } });
        if (next) await tx.clientContact.update({ where: { id: next.id }, data: { isPrimary: true } });
      }
      await this.audit.record(tx, { action: 'client.contact_removed', entityType: 'client', entityId: clientId, summary: `Removed contact ${contact.name}` });
    });
  }

  // ───────────── activities ─────────────

  /** Communication history: client activities plus activities of leads converted into this client. */
  listActivities(clientId: string, q: CrmActivityListQuery): Promise<Paginated<CrmActivityDto>> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.load(tx, tenantId, clientId);
      const where: Prisma.CrmActivityWhereInput = {
        tenantId,
        OR: [{ clientId }, { lead: { convertedClientId: clientId, tenantId } }],
      };
      const [rows, total] = await Promise.all([
        tx.crmActivity.findMany({ where, include: activityInclude, orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }], ...pageArgs(q) }),
        tx.crmActivity.count({ where }),
      ]);
      return paginated(rows.map(toActivityDto), total, q);
    });
  }

  addActivity(clientId: string, input: CrmActivityInput): Promise<CrmActivityDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.load(tx, tenantId, clientId);
      const activity = await tx.crmActivity.create({
        data: {
          tenantId,
          clientId,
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

  private async load(tx: Tx, tenantId: string, id: string): Promise<ClientRow> {
    return assertFound(await tx.client.findFirst({ where: { id, tenantId, deletedAt: null }, include: clientInclude }), 'Client');
  }

  /** Project counts, open-invoice counts and outstanding balance per client. */
  private async aggregates(tx: Tx, tenantId: string, ids: string[]): Promise<Map<string, ClientAggregates>> {
    const out = new Map<string, ClientAggregates>(ids.map((id) => [id, { projects: 0, openInvoices: 0, outstanding: 0 }]));
    if (!ids.length) return out;
    const [projects, invoices] = await Promise.all([
      tx.project.groupBy({ by: ['clientId'], where: { tenantId, clientId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
      tx.invoice.groupBy({
        by: ['clientId'],
        where: { tenantId, clientId: { in: ids }, status: { in: [...OPEN_INVOICE_STATUSES] } },
        _count: { _all: true },
        _sum: { balanceDue: true },
      }),
    ]);
    for (const p of projects) if (p.clientId) out.get(p.clientId)!.projects = p._count._all;
    for (const i of invoices) {
      const agg = out.get(i.clientId)!;
      agg.openInvoices = i._count._all;
      agg.outstanding = i._sum.balanceDue ?? 0;
    }
    return out;
  }
}
