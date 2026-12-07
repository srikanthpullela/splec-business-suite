import type { Paginated } from '@splec/shared';

export interface PageParams {
  page: number;
  pageSize: number;
}

/** Prisma skip/take for a page. */
export function pageArgs(p: PageParams) {
  return { skip: (p.page - 1) * p.pageSize, take: p.pageSize };
}

export function paginated<T>(items: T[], total: number, p: PageParams): Paginated<T> {
  return { items, total, page: p.page, pageSize: p.pageSize };
}

/**
 * Parses `sort` ("name" or "-createdAt") into a Prisma orderBy, restricted to an allow-list.
 * Falls back to `fallback` when absent/invalid.
 */
export function orderBy<T extends string>(sort: string | undefined, allowed: readonly T[], fallback: Record<string, 'asc' | 'desc'>) {
  if (!sort) return fallback;
  const desc = sort.startsWith('-');
  const field = (desc ? sort.slice(1) : sort) as T;
  return allowed.includes(field) ? { [field]: desc ? 'desc' : 'asc' } : fallback;
}
