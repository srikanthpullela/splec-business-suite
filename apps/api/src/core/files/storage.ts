import { PayloadTooLargeException } from '@nestjs/common';
import type { StorageArea } from '@splec/shared';
import { planLimits } from '../../modules/platform/subscription/plan.mapper';
import { loadEnv } from '../config/env';
import type { Tx } from '../db/db.service';

const MB = 1024 * 1024;
const GB = 1024 * MB;

// Uploaded files (images in ideas, attachments on tickets, expenses and assets, documents) are stored in PostgreSQL, so
// each company's total is capped: its plan's storage limit, but never more than this server allows
// (FILE_STORAGE_LIMIT_MB, 500 MB by default, since the free database holds 1 GB for everything).

/** Bytes of files the company has stored. */
export async function storageUsedBytes(tx: Tx, tenantId: string): Promise<number> {
  const sums = await Promise.all([
    tx.ideaImage.aggregate({ where: { tenantId }, _sum: { size: true } }),
    tx.attachment.aggregate({ where: { tenantId }, _sum: { size: true } }),
    tx.documentVersion.aggregate({ where: { tenantId }, _sum: { size: true } }),
  ]);
  return sums.reduce((total, s) => total + (s._sum.size ?? 0), 0);
}

export interface StorageLimit {
  bytes: number;
  /** `server`: FILE_STORAGE_LIMIT_MB is the lower of the two; `plan`: the plan's storage is. */
  source: 'server' | 'plan';
  /** What the plan includes; null = unlimited. */
  planBytes: number | null;
}

/** The company's file storage limit and where it comes from. */
export async function storageLimit(tx: Tx, tenantId: string): Promise<StorageLimit> {
  const server = loadEnv().FILE_STORAGE_LIMIT_MB * MB;
  const subscription = await tx.subscription.findUnique({ where: { tenantId }, include: { plan: true } });
  const planGb = subscription ? planLimits(subscription.plan).storageGb : null;
  const planBytes = planGb === null ? null : planGb * GB;
  return planBytes !== null && planBytes <= server ? { bytes: planBytes, source: 'plan', planBytes } : { bytes: server, source: 'server', planBytes };
}

/** The company's file storage limit in bytes. */
export async function storageLimitBytes(tx: Tx, tenantId: string): Promise<number> {
  return (await storageLimit(tx, tenantId)).bytes;
}

type UploaderGroup = { uploadedById: string | null; _sum: { size: number | null }; _count: { _all: number } };

/** Bytes and files per area, and per uploader across all areas (uploaders largest first). */
export async function storageBreakdown(
  tx: Tx,
  tenantId: string,
): Promise<{ byArea: { area: StorageArea; bytes: number; files: number }[]; byUploader: { membershipId: string | null; bytes: number; files: number }[] }> {
  const totals = { _sum: { size: true }, _count: { _all: true } } as const;
  const groups = await Promise.all([
    tx.documentVersion.groupBy({ by: ['uploadedById'], where: { tenantId }, ...totals }),
    tx.ideaImage.groupBy({ by: ['uploadedById'], where: { tenantId }, ...totals }),
    tx.attachment.groupBy({ by: ['uploadedById'], where: { tenantId, taskId: { not: null } }, ...totals }),
    tx.attachment.groupBy({ by: ['uploadedById'], where: { tenantId, expenseId: { not: null } }, ...totals }),
    tx.attachment.groupBy({ by: ['uploadedById'], where: { tenantId, assetId: { not: null } }, ...totals }),
    tx.attachment.groupBy({ by: ['uploadedById'], where: { tenantId, taskId: null, expenseId: null, assetId: null }, ...totals }),
  ]);
  const areas: StorageArea[] = ['documents', 'ideas', 'tickets', 'expenses', 'assets', 'unsaved'];
  const uploaders = new Map<string | null, { bytes: number; files: number }>();
  const byArea = areas.map((area, i) => {
    let bytes = 0;
    let files = 0;
    for (const g of groups[i] as UploaderGroup[]) {
      const size = g._sum.size ?? 0;
      bytes += size;
      files += g._count._all;
      const u = uploaders.get(g.uploadedById) ?? { bytes: 0, files: 0 };
      uploaders.set(g.uploadedById, { bytes: u.bytes + size, files: u.files + g._count._all });
    }
    return { area, bytes, files };
  });
  return {
    byArea: byArea.sort((a, b) => b.bytes - a.bytes),
    byUploader: [...uploaders].map(([membershipId, t]) => ({ membershipId, ...t })).sort((a, b) => b.bytes - a.bytes),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < GB) return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
  return `${(bytes / GB).toFixed(1)} GB`;
}

/** Throws 413 STORAGE_FULL when `incoming` more bytes would take the company over its limit. */
export async function assertStorageRoom(tx: Tx, tenantId: string, incoming: number): Promise<void> {
  const [used, limit] = await Promise.all([storageUsedBytes(tx, tenantId), storageLimitBytes(tx, tenantId)]);
  if (used + incoming <= limit) return;
  throw new PayloadTooLargeException({
    message: `File storage is full (${formatBytes(used)} of ${formatBytes(limit)} used). Delete files you no longer need, or ask the platform admin for more space.`,
    code: 'STORAGE_FULL',
    details: { usedBytes: used, limitBytes: limit },
  });
}
