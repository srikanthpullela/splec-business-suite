import { Prisma } from '@prisma/client';

/** Decimal → fixed 2-dp string (null-safe). Money is always serialized as strings. */
export function money(v: Prisma.Decimal | number | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return new Prisma.Decimal(v).toFixed(2);
}

/** Date → YYYY-MM-DD (for @db.Date columns). */
export function dateOnly(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** 'YYYY-MM-DD' | ISO string | null → Date | null for Prisma writes. */
export function toDate(v: string | null | undefined): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  return new Date(v.length === 10 ? `${v}T00:00:00.000Z` : v);
}
