import { Prisma } from '@prisma/client';
import type { ClientContactDto, ClientDto, CrmActivityDto, LeadDto, PipelineStageRef } from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { money } from '../../common/serialize';

export const stageRefSelect = { id: true, name: true, type: true, color: true } as const;

export const leadInclude = {
  stage: { select: stageRefSelect },
  assignedTo: { include: memberInclude },
} satisfies Prisma.LeadInclude;

export type LeadRow = Prisma.LeadGetPayload<{ include: typeof leadInclude }>;

export function toLeadDto(l: LeadRow): LeadDto {
  return {
    id: l.id,
    title: l.title,
    contactName: l.contactName,
    companyName: l.companyName,
    email: l.email,
    phone: l.phone,
    source: l.source,
    interestedServices: l.interestedServices,
    budget: money(l.budget),
    currency: l.currency,
    expectedTimeline: l.expectedTimeline,
    requirements: l.requirements,
    stageId: l.stageId,
    stage: l.stage as PipelineStageRef,
    position: l.position,
    assignedTo: toMemberRef(l.assignedTo),
    followUpAt: l.followUpAt?.toISOString() ?? null,
    lostReason: l.lostReason,
    wonAt: l.wonAt?.toISOString() ?? null,
    lostAt: l.lostAt?.toISOString() ?? null,
    convertedClientId: l.convertedClientId,
    tags: l.tags,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
  };
}

export const activityInclude = { author: { include: memberInclude } } satisfies Prisma.CrmActivityInclude;
export type ActivityRow = Prisma.CrmActivityGetPayload<{ include: typeof activityInclude }>;

export function toActivityDto(a: ActivityRow): CrmActivityDto {
  return {
    id: a.id,
    type: a.type,
    content: a.content,
    occurredAt: a.occurredAt.toISOString(),
    author: toMemberRef(a.author),
    leadId: a.leadId,
    clientId: a.clientId,
    createdAt: a.createdAt.toISOString(),
  };
}

export const clientInclude = {
  owner: { include: memberInclude },
  _count: { select: { contacts: true } },
} satisfies Prisma.ClientInclude;
export type ClientRow = Prisma.ClientGetPayload<{ include: typeof clientInclude }>;

export interface ClientAggregates {
  projects: number;
  openInvoices: number;
  outstanding: Prisma.Decimal | string | number;
}

export function toClientDto(c: ClientRow, agg: ClientAggregates): ClientDto {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    status: c.status,
    email: c.email,
    phone: c.phone,
    website: c.website,
    industry: c.industry,
    gstin: c.gstin,
    pan: c.pan,
    addressLine1: c.addressLine1,
    addressLine2: c.addressLine2,
    city: c.city,
    state: c.state,
    stateCode: c.stateCode,
    postalCode: c.postalCode,
    country: c.country,
    currency: c.currency,
    paymentTermsDays: c.paymentTermsDays,
    notes: c.notes,
    owner: toMemberRef(c.owner),
    source: c.source,
    convertedFromLeadId: c.convertedFromLeadId,
    counts: { projects: agg.projects, openInvoices: agg.openInvoices, contacts: c._count.contacts },
    outstanding: money(agg.outstanding) ?? '0.00',
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

type ContactRow = Prisma.ClientContactGetPayload<object>;

export function toContactDto(c: ContactRow): ClientContactDto {
  return {
    id: c.id,
    clientId: c.clientId,
    name: c.name,
    email: c.email,
    phone: c.phone,
    designation: c.designation,
    isPrimary: c.isPrimary,
    createdAt: c.createdAt.toISOString(),
  };
}
