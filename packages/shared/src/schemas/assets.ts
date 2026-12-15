import { z } from 'zod';
import { ASSET_CATEGORIES, ASSET_STATUSES, type AssetCategory, type AssetStatus } from '../enums';
import type { MemberRef } from '../types';
import { attachmentIdsSchema, type AttachmentDto } from './attachments';
import { listQuerySchema, moneySchema, optionalText, uuidSchema } from './common';

// Assets: laptops, phones, licences and other company equipment, who has them and their history.

const isoDate = z.iso.date();
const emptyToNull = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? null : v), schema.optional().nullable());
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(z.enum(values)).optional());

/** `AST-0001`: the tag shown on screens and printed on stickers. */
export const assetTag = (number: number) => `AST-${String(number).padStart(4, '0')}`;

/** Statuses set by hand. `ASSIGNED` follows from giving the asset to someone and ends when it is returned. */
export const ASSET_MANUAL_STATUSES = ['IN_STOCK', 'IN_REPAIR', 'RETIRED', 'LOST'] as const satisfies readonly AssetStatus[];
export type AssetManualStatus = (typeof ASSET_MANUAL_STATUSES)[number];

/** Warranties ending within this many days are flagged. */
export const ASSET_WARRANTY_WARNING_DAYS = 30;

const assetFields = {
  name: z.string().trim().min(1, 'Name is required').max(200),
  category: z.enum(ASSET_CATEGORIES),
  status: z.enum(ASSET_MANUAL_STATUSES).optional(),
  brand: optionalText(100),
  model: optionalText(100),
  serialNumber: optionalText(100),
  location: optionalText(200),
  purchaseDate: emptyToNull(isoDate),
  purchaseCost: emptyToNull(moneySchema),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code').optional(),
  vendor: optionalText(200),
  warrantyUntil: emptyToNull(isoDate),
  notes: optionalText(2000),
};

export const createAssetSchema = z
  .object({
    ...assetFields,
    /** Hand it to someone straight away. */
    assignedToId: emptyToNull(uuidSchema),
    /** Photos, invoices and warranty cards uploaded while filling in the form. */
    attachmentIds: attachmentIdsSchema,
  })
  .refine((v) => !(v.assignedToId && v.status && v.status !== 'IN_STOCK'), {
    message: 'An asset given to someone is in use. Leave the status empty or don’t assign it yet.',
    path: ['status'],
  });
export type CreateAssetInput = z.output<typeof createAssetSchema>;
export type CreateAssetForm = z.input<typeof createAssetSchema>;

export const updateAssetSchema = z.object(assetFields).partial();
export type UpdateAssetInput = z.output<typeof updateAssetSchema>;

export const assignAssetSchema = z.object({
  membershipId: uuidSchema,
  /** Handover date; today when omitted. */
  assignedOn: isoDate.optional(),
  note: optionalText(500),
});
export type AssignAssetInput = z.output<typeof assignAssetSchema>;

export const returnAssetSchema = z.object({
  /** Where the asset goes once it is back. */
  status: z.enum(ASSET_MANUAL_STATUSES).default('IN_STOCK'),
  /** Return date; today when omitted. */
  returnedOn: isoDate.optional(),
  note: optionalText(500),
});
export type ReturnAssetInput = z.output<typeof returnAssetSchema>;
export type ReturnAssetForm = z.input<typeof returnAssetSchema>;

export const assetListQuerySchema = listQuerySchema.extend({
  category: csv(ASSET_CATEGORIES as unknown as readonly [AssetCategory, ...AssetCategory[]]),
  status: csv(ASSET_STATUSES as unknown as readonly [AssetStatus, ...AssetStatus[]]),
  /** A member's id, or `none` for assets nobody has. */
  assignedToId: z.union([uuidSchema, z.literal('none')]).optional(),
  /** Warranty ending within 30 days (`expiring`) or already over (`expired`). */
  warranty: z.enum(['expiring', 'expired']).optional(),
});
export type AssetListQuery = z.output<typeof assetListQuerySchema>;

// ───────────────────────────── DTOs ─────────────────────────────

export interface AssetDto {
  id: string;
  number: number;
  /** `AST-0001` */
  tag: string;
  name: string;
  category: AssetCategory;
  status: AssetStatus;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
  purchaseDate: string | null;
  purchaseCost: string | null;
  currency: string;
  vendor: string | null;
  warrantyUntil: string | null;
  notes: string | null;
  assignedTo: MemberRef | null;
  assignedOn: string | null;
  fileCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssetAssignmentDto {
  id: string;
  member: MemberRef | null;
  assignedOn: string;
  /** Null while they still have it. */
  returnedOn: string | null;
  note: string | null;
  returnNote: string | null;
  assignedBy: MemberRef | null;
  returnedBy: MemberRef | null;
}

export interface AssetDetailDto extends AssetDto {
  createdBy: MemberRef | null;
  /** Newest first. */
  assignments: AssetAssignmentDto[];
  /** Photos, invoices and warranty cards, oldest first. */
  attachments: AttachmentDto[];
}

export interface AssetSummaryDto {
  total: number;
  byStatus: { status: AssetStatus; count: number }[];
  byCategory: { category: AssetCategory; count: number }[];
  /** Purchase cost of assets still owned (not retired or lost), in the company currency. */
  currency: string;
  value: string;
  /** Owned assets whose warranty ends within 30 days, or has ended. */
  warrantyExpiring: number;
  warrantyExpired: number;
}
