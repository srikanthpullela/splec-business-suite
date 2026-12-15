import { PayloadTooLargeException } from '@nestjs/common';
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

/** The company's file storage limit in bytes. */
export async function storageLimitBytes(tx: Tx, tenantId: string): Promise<number> {
  const server = loadEnv().FILE_STORAGE_LIMIT_MB * MB;
  const subscription = await tx.subscription.findUnique({ where: { tenantId }, include: { plan: true } });
  const planGb = subscription ? planLimits(subscription.plan).storageGb : null;
  return planGb === null ? server : Math.min(server, planGb * GB);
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
