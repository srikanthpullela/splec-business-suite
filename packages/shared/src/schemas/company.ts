import { z } from 'zod';
import { BUSINESS_TYPES, INDIAN_STATES, type BusinessType } from '../enums';
import type { MemberRef } from '../types';
import { currencySchema, gstinSchema, optionalText } from './common';

const STATE_CODES = new Set(INDIAN_STATES.map((s) => s.code));

/** Indian PAN: 5 letters + 4 digits + 1 letter. */
export const panSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Invalid PAN format');

/** Optional field helper: '' → null, otherwise validated by `schema`. */
const optional = <T extends z.ZodType>(schema: T) =>
  z
    .union([z.literal(''), z.null(), schema])
    .optional()
    .transform((v) => (v === '' ? null : v) as z.output<T> | null | undefined);

export const gstStateCodeSchema = z
  .string()
  .trim()
  .refine((v) => STATE_CODES.has(v), 'Select a valid GST state');

const urlSchema = z
  .string()
  .trim()
  .max(500)
  .regex(/^https?:\/\/\S+$/i, 'Enter a full URL starting with http:// or https://');

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0f3b45');

const prefixSchema = z
  .string()
  .trim()
  .min(1, 'Required')
  .max(12)
  .regex(/^[A-Za-z0-9/_-]+$/, 'Use letters, numbers, - _ or /');

/** GSTIN's first two digits must match the selected state; embedded PAN must match PAN. */
function checkGstConsistency(
  v: { gstin?: string | null; stateCode?: string | null; pan?: string | null },
  ctx: z.RefinementCtx,
) {
  if (!v.gstin) return;
  const code = v.gstin.slice(0, 2);
  if (!STATE_CODES.has(code)) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN state code is not a valid Indian state' });
  if (v.stateCode && v.stateCode !== code) {
    ctx.addIssue({ code: 'custom', path: ['stateCode'], message: `GSTIN belongs to state code ${code}` });
  }
  if (v.pan && v.pan !== v.gstin.slice(2, 12)) {
    ctx.addIssue({ code: 'custom', path: ['pan'], message: 'PAN does not match the PAN inside the GSTIN' });
  }
}

export const updateCompanyProfileSchema = z
  .object({
    displayName: z.string().trim().min(2, 'Company name is too short').max(120),
    legalName: optionalText(200),
    logoUrl: optional(urlSchema),
    email: optional(z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'))),
    phone: optionalText(30),
    website: optional(urlSchema),
    businessType: z.enum(BUSINESS_TYPES),
    industry: optionalText(80),
    registrationNumber: optionalText(50),
    gstin: optional(gstinSchema),
    pan: optional(panSchema),
    addressLine1: optionalText(200),
    addressLine2: optionalText(200),
    city: optionalText(80),
    stateCode: optional(gstStateCodeSchema),
    postalCode: optionalText(12),
    country: z.string().trim().toUpperCase().length(2, 'Use a 2-letter country code'),
    currency: currencySchema,
    timezone: z.string().trim().min(1).max(64),
    locale: z
      .string()
      .trim()
      .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Use a locale like en-IN'),
    fiscalYearStartMonth: z.coerce.number().int().min(1).max(12),
    invoicePrefix: prefixSchema,
    invoiceNextNumber: z.coerce.number().int().min(1).max(99_999_999),
    quotePrefix: prefixSchema,
    brandColor: optional(hexColorSchema),
    weeklyDirectorEmailEnabled: z.boolean(),
  })
  .partial()
  .superRefine(checkGstConsistency);
export type UpdateCompanyProfileInput = z.input<typeof updateCompanyProfileSchema>;
export type UpdateCompanyProfile = z.output<typeof updateCompanyProfileSchema>;

export interface CompanyProfileDto {
  tenantId: string;
  slug: string;
  displayName: string;
  legalName: string | null;
  logoUrl: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  businessType: BusinessType;
  industry: string | null;
  registrationNumber: string | null;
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
  timezone: string;
  locale: string;
  fiscalYearStartMonth: number;
  invoicePrefix: string;
  invoiceNextNumber: number;
  quotePrefix: string;
  brandColor: string | null;
  weeklyDirectorEmailEnabled: boolean;
  updatedAt: string;
}

export const departmentSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(80),
  code: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .max(12)
      .regex(/^[A-Z0-9_-]+$/, 'Use letters, numbers, - or _'),
  ),
  description: optionalText(500),
  headId: optional(z.uuid()),
});
export const updateDepartmentSchema = departmentSchema.partial();
export type DepartmentInput = z.input<typeof departmentSchema>;
export type UpdateDepartmentInput = z.input<typeof updateDepartmentSchema>;

export interface DepartmentDto {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  head: MemberRef | null;
  memberCount: number;
  createdAt: string;
}

const branchBase = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(80),
  isHeadOffice: z.boolean().default(false),
  addressLine1: optionalText(200),
  city: optionalText(80),
  stateCode: optional(gstStateCodeSchema),
  postalCode: optionalText(12),
  country: z.string().trim().toUpperCase().length(2).default('IN'),
  gstin: optional(gstinSchema),
});
export const branchSchema = branchBase.superRefine(checkGstConsistency);
export const updateBranchSchema = branchBase
  .extend({ isHeadOffice: z.boolean().optional(), country: z.string().trim().toUpperCase().length(2).optional() })
  .partial()
  .superRefine(checkGstConsistency);
export type BranchInput = z.input<typeof branchSchema>;
export type UpdateBranchInput = z.input<typeof updateBranchSchema>;

export interface BranchDto {
  id: string;
  name: string;
  isHeadOffice: boolean;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  postalCode: string | null;
  country: string;
  gstin: string | null;
  employeeCount: number;
  createdAt: string;
}

/** Resolves a GST state code to its name. */
export function gstStateName(code: string | null | undefined): string | null {
  if (!code) return null;
  return INDIAN_STATES.find((s) => s.code === code)?.name ?? null;
}
