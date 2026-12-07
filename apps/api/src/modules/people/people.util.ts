import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../../core/audit/audit.service';

export const badRequest = (message: string, code = 'BAD_REQUEST', details?: { path: string; message: string }[]) =>
  new BadRequestException({ message, code, details });

const IGNORED = new Set(['updatedAt', 'createdAt', '_count']);

/** Audit diff between two rows, ignoring timestamps and relation counts. */
export function changesOf(before: object, after: object): Prisma.InputJsonObject {
  const a = Object.fromEntries(Object.entries(after).filter(([k]) => !IGNORED.has(k)));
  return AuditService.diff(before as Record<string, unknown>, a) as Prisma.InputJsonObject;
}

export function fullName(u: { firstName: string; lastName: string }) {
  return `${u.firstName} ${u.lastName}`.trim();
}
