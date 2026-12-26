import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { requestContext } from '../context/request-context';
import type { Tx } from '../db/db.service';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  changes?: Prisma.InputJsonValue;
  tenantId?: string;
  /** Explicit actor for public flows without a signed-in user (e.g. accepting an invitation). */
  actor?: { userId: string; name: string };
  /** Omit actor and request metadata for privacy-sensitive access events. */
  anonymous?: boolean;
}

/**
 * Append-only audit trail for important business, financial, administrative and integration
 * operations. Always written inside the same transaction as the change it describes.
 */
@Injectable()
export class AuditService {
  async record(tx: Tx, entry: AuditEntry) {
    const ctx = requestContext();
    const tenantId = entry.tenantId ?? ctx.auth?.tenantId;
    if (!tenantId) return;
    await tx.auditLog.create({
      data: {
        tenantId,
        actorUserId: entry.anonymous ? null : entry.actor?.userId ?? ctx.auth?.userId ?? null,
        actorName: entry.anonymous ? null : entry.actor?.name ?? ctx.auth?.name ?? 'System',
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        summary: entry.summary,
        changes: entry.changes,
        ip: entry.anonymous ? null : ctx.ip,
        userAgent: entry.anonymous ? null : ctx.userAgent?.slice(0, 300),
        requestId: entry.anonymous ? null : ctx.requestId,
      },
    });
  }

  /** Returns `{ field: { from, to } }` for fields that changed (useful for `changes`). */
  static diff<T extends Record<string, unknown>>(before: T, after: Partial<T>): Record<string, { from: unknown; to: unknown }> {
    const out: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys(after)) {
      const a = normalise(before[key]);
      const b = normalise(after[key]);
      if (JSON.stringify(a) !== JSON.stringify(b)) out[key] = { from: a, to: b };
    }
    return out;
  }
}

function normalise(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === 'object' && 'toFixed' in (v as object)) return String(v);
  return v ?? null;
}
