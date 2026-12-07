import { z } from 'zod';

export const uuidSchema = z.uuid();

/** Query params accepted by every list endpoint. */
export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
  sort: z
    .string()
    .regex(/^-?[a-zA-Z_.]+$/)
    .optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

/** Money as a decimal string or number with at most 2 decimals. Stored as NUMERIC(14,2). */
export const moneySchema = z.coerce
  .number()
  .finite()
  .min(0)
  .max(999_999_999_999)
  .transform((n) => Math.round(n * 100) / 100);

export const optionalText = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' ? null : v));

/** ISO date (YYYY-MM-DD) or full ISO datetime. Empty string → null. */
export const optionalDate = z
  .union([z.iso.date(), z.iso.datetime({ offset: true }), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : v === '' ? null : v));

export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Use a 3-letter ISO currency code');

/** Indian GSTIN: 2-digit state code + PAN + entity + Z + checksum. */
export const gstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Invalid GSTIN format');
