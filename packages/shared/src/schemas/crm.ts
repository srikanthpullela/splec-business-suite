import { z } from 'zod';
import {
  CLIENT_STATUSES,
  CLIENT_TYPES,
  CRM_ACTIVITY_TYPES,
  LEAD_SOURCES,
  PIPELINE_STAGE_TYPES,
  type ClientStatus,
  type ClientType,
  type CrmActivityType,
  type LeadSource,
  type PipelineStageType,
} from '../enums';
import type { MemberRef } from '../types';
import { currencySchema, gstinSchema, listQuerySchema, moneySchema, optionalDate, optionalText } from './common';

// Zod schemas for the CRM module (leads, pipeline, clients, contacts, activities).
// Shared by API validation and web forms.

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Optional e-mail: trimmed, lower-cased, '' → null. */
const crmEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((v) => v === '' || emailRegex.test(v), 'Enter a valid email address')
  .optional()
  .nullable()
  .transform((v) => (v === '' ? null : v));

const crmPhone = z
  .string()
  .trim()
  .max(30)
  .refine((v) => v === '' || /^[+0-9()\-\s.]{5,30}$/.test(v), 'Enter a valid phone number')
  .optional()
  .nullable()
  .transform((v) => (v === '' ? null : v));

const optionalMemberId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const tagList = z.array(z.string().trim().min(1).max(40)).max(20);
const serviceList = z.array(z.string().trim().min(1).max(80)).max(30);

const optionalBudget = z
  .union([moneySchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

// ───────────────────────────── Leads ─────────────────────────────

/** Editable lead fields without defaults (so `.partial()` never resets values on update). */
const leadFields = z.object({
  title: z.string().trim().max(200).optional(),
  contactName: z.string().trim().min(1, 'Contact name is required').max(120),
  companyName: optionalText(160),
  email: crmEmail,
  phone: crmPhone,
  source: z.enum(LEAD_SOURCES),
  interestedServices: serviceList,
  budget: optionalBudget,
  currency: currencySchema,
  expectedTimeline: optionalText(120),
  requirements: optionalText(10_000),
  assignedToId: optionalMemberId,
  followUpAt: optionalDate,
  tags: tagList,
});

export const createLeadSchema = leadFields.extend({
  source: z.enum(LEAD_SOURCES).default('MANUAL'),
  interestedServices: serviceList.default([]),
  currency: currencySchema.default('INR'),
  tags: tagList.default([]),
  /** Defaults to the first OPEN stage. */
  stageId: z.uuid().optional(),
});
export type CreateLeadInput = z.output<typeof createLeadSchema>;
export type CreateLeadFormValues = z.input<typeof createLeadSchema>;

export const updateLeadSchema = leadFields.partial().extend({
  title: z.string().trim().min(1).max(200).optional(),
});
export type UpdateLeadInput = z.output<typeof updateLeadSchema>;

export const LEAD_SORT_FIELDS = ['createdAt', 'updatedAt', 'budget', 'followUpAt', 'contactName', 'title', 'position'] as const;

const leadFilters = {
  q: z.string().trim().max(200).optional(),
  stageId: z.uuid().optional(),
  stageType: z.enum(PIPELINE_STAGE_TYPES).optional(),
  /** Membership id or 'me'. */
  assignedToId: z.union([z.literal('me'), z.uuid()]).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  /** Open leads whose follow-up is overdue or due within 7 days. */
  followUpDue: z.stringbool().optional(),
};

export const leadListQuerySchema = listQuerySchema.extend(leadFilters);
export type LeadListQuery = z.output<typeof leadListQuerySchema>;

export const leadBoardQuerySchema = z.object(leadFilters);
export type LeadBoardQuery = z.output<typeof leadBoardQuerySchema>;

export const moveLeadSchema = z.object({
  stageId: z.uuid(),
  /** 0-based index within the target stage (after removing the lead). Omit to append. */
  position: z.number().int().min(0).max(100_000).optional(),
  lostReason: optionalText(1000),
});
export type MoveLeadInput = z.output<typeof moveLeadSchema>;

export const convertLeadSchema = z.object({
  /** Link to this existing client instead of creating a new one. */
  existingClientId: z.uuid().optional(),
  /** Create a new client even though possible duplicates exist. */
  createNew: z.boolean().optional().default(false),
});
export type ConvertLeadInput = z.output<typeof convertLeadSchema>;

// ───────────────────────────── Activities ─────────────────────────────

/** Activity types that users can log manually (STAGE_CHANGE is system-generated). */
export const MANUAL_CRM_ACTIVITY_TYPES = ['NOTE', 'CALL', 'EMAIL', 'MEETING', 'FOLLOW_UP'] as const satisfies readonly CrmActivityType[];

export const crmActivitySchema = z.object({
  type: z.enum(MANUAL_CRM_ACTIVITY_TYPES),
  content: z.string().trim().min(1, 'Write something').max(5000),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
});
export type CrmActivityInput = z.output<typeof crmActivitySchema>;

export const crmActivityListQuerySchema = listQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type CrmActivityListQuery = z.output<typeof crmActivityListQuerySchema>;

// ───────────────────────────── Pipeline stages ─────────────────────────────

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #6366f1');

export const pipelineStageSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(60),
  type: z.enum(PIPELINE_STAGE_TYPES).default('OPEN'),
  color: hexColor.optional().nullable(),
});
export type PipelineStageInput = z.output<typeof pipelineStageSchema>;

export const updatePipelineStageSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  type: z.enum(PIPELINE_STAGE_TYPES).optional(),
  color: hexColor.optional().nullable(),
});
export type UpdatePipelineStageInput = z.output<typeof updatePipelineStageSchema>;

export const reorderStagesSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(50),
});
export type ReorderStagesInput = z.output<typeof reorderStagesSchema>;

// ───────────────────────────── Clients ─────────────────────────────

const optionalGstin = z
  .union([gstinSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const optionalPan = z
  .union([
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Invalid PAN format'),
    z.literal(''),
    z.null(),
  ])
  .optional()
  .transform((v) => (v === '' ? null : v));

const optionalStateCode = z
  .union([z.string().trim().regex(/^[0-9]{2}$/, 'Use the 2-digit GST state code'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const clientFields = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  type: z.enum(CLIENT_TYPES),
  status: z.enum(CLIENT_STATUSES),
  email: crmEmail,
  phone: crmPhone,
  website: optionalText(300),
  industry: optionalText(120),
  gstin: optionalGstin,
  pan: optionalPan,
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  city: optionalText(100),
  state: optionalText(100),
  stateCode: optionalStateCode,
  postalCode: optionalText(20),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code'),
  currency: currencySchema,
  paymentTermsDays: z.coerce.number().int().min(0).max(365),
  notes: optionalText(10_000),
  ownerId: optionalMemberId,
  source: z.enum(LEAD_SOURCES).optional().nullable(),
});

export const createClientSchema = clientFields.extend({
  type: z.enum(CLIENT_TYPES).default('COMPANY'),
  status: z.enum(CLIENT_STATUSES).default('ACTIVE'),
  country: clientFields.shape.country.default('IN'),
  currency: currencySchema.default('INR'),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(15),
});
export type CreateClientInput = z.output<typeof createClientSchema>;
export type CreateClientFormValues = z.input<typeof createClientSchema>;

export const updateClientSchema = clientFields.partial();
export type UpdateClientInput = z.output<typeof updateClientSchema>;

export const CLIENT_SORT_FIELDS = ['name', 'createdAt', 'updatedAt'] as const;

export const clientListQuerySchema = listQuerySchema.extend({
  status: z.enum(CLIENT_STATUSES).optional(),
  type: z.enum(CLIENT_TYPES).optional(),
  ownerId: z.union([z.literal('me'), z.uuid()]).optional(),
});
export type ClientListQuery = z.output<typeof clientListQuerySchema>;

export const clientContactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  email: crmEmail,
  phone: crmPhone,
  designation: optionalText(120),
  isPrimary: z.boolean().optional().default(false),
});
export type ClientContactInput = z.output<typeof clientContactSchema>;
export type ClientContactFormValues = z.input<typeof clientContactSchema>;

export const updateClientContactSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: crmEmail,
  phone: crmPhone,
  designation: optionalText(120),
  isPrimary: z.boolean().optional(),
});
export type UpdateClientContactInput = z.output<typeof updateClientContactSchema>;

// ───────────────────────────── DTOs ─────────────────────────────

export interface PipelineStageRef {
  id: string;
  name: string;
  type: PipelineStageType;
  color: string | null;
}

export interface PipelineStageDto extends PipelineStageRef {
  position: number;
  leadCount: number;
  /** Sum of lead budgets in the stage (decimal string). */
  totalValue: string;
}

export interface LeadDto {
  id: string;
  title: string;
  contactName: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  source: LeadSource;
  interestedServices: string[];
  budget: string | null;
  currency: string;
  expectedTimeline: string | null;
  requirements: string | null;
  stageId: string;
  stage: PipelineStageRef;
  position: number;
  assignedTo: MemberRef | null;
  followUpAt: string | null;
  lostReason: string | null;
  wonAt: string | null;
  lostAt: string | null;
  convertedClientId: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LeadDetailDto extends LeadDto {
  activitiesCount: number;
  convertedClient: { id: string; name: string } | null;
}

export interface LeadBoardStageDto extends PipelineStageDto {
  leads: LeadDto[];
}

export interface LeadBoardDto {
  stages: LeadBoardStageDto[];
}

export interface DuplicateClientDto {
  id: string;
  name: string;
  type: ClientType;
  email: string | null;
  phone: string | null;
  matchedOn: ('email' | 'name')[];
}

export interface CrmActivityDto {
  id: string;
  type: CrmActivityType;
  content: string;
  occurredAt: string;
  author: MemberRef | null;
  leadId: string | null;
  clientId: string | null;
  createdAt: string;
}

export interface ClientContactDto {
  id: string;
  clientId: string;
  name: string;
  email: string | null;
  phone: string | null;
  designation: string | null;
  isPrimary: boolean;
  createdAt: string;
}

export interface ClientDto {
  id: string;
  name: string;
  type: ClientType;
  status: ClientStatus;
  email: string | null;
  phone: string | null;
  website: string | null;
  industry: string | null;
  gstin: string | null;
  pan: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  postalCode: string | null;
  country: string;
  currency: string;
  paymentTermsDays: number;
  notes: string | null;
  owner: MemberRef | null;
  source: LeadSource | null;
  convertedFromLeadId: string | null;
  counts: { projects: number; openInvoices: number; contacts: number };
  /** Sum of balance due on issued / partially paid / overdue invoices. */
  outstanding: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClientDetailDto extends ClientDto {
  primaryContact: ClientContactDto | null;
  stats: { projects: number; totalInvoiced: string; totalPaid: string; outstanding: string };
}

export interface ConvertLeadResultDto {
  client: ClientDto;
  lead: LeadDto;
  linkedExisting: boolean;
}

export interface CrmAnalyticsDto {
  totals: {
    open: number;
    won: number;
    lost: number;
    /** Won ÷ (won + lost) × 100, one decimal. */
    conversionRate: number;
    /** Sum of budgets of OPEN leads. */
    pipelineValue: string;
    wonThisMonth: number;
    wonValueThisMonth: string;
  };
  byStage: { stageId: string; name: string; type: PipelineStageType; color: string | null; count: number; value: string }[];
  bySource: { source: LeadSource; count: number; won: number }[];
  /** Last 6 months (oldest first), month = YYYY-MM in the company timezone. */
  wonByMonth: { month: string; count: number; value: string }[];
  followUpsDue: LeadDto[];
  byAssignee: { member: MemberRef | null; open: number; won: number; wonValue: string }[];
}
