import { z } from 'zod';
import type { MemberRef } from '../types';

// Attachments: screenshots on tickets, receipts on expenses, and photos, invoices and warranty cards on
// assets. Files are stored with the company's data and count toward its file storage (core/files/storage.ts).

/** Largest file the API accepts (the web app shrinks screenshots and photos before uploading). */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const ATTACHMENT_TYPES = [...ATTACHMENT_IMAGE_TYPES, 'application/pdf'] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];
/** Most files one ticket, expense or asset can hold. */
export const ATTACHMENTS_PER_ITEM_MAX = 30;

export const attachmentUrl = (id: string) => `/api/v1/attachments/${id}`;
export const isImageType = (type: string | null | undefined) => (ATTACHMENT_IMAGE_TYPES as readonly string[]).includes(type ?? '');

/** Upload straight onto an existing ticket, expense or asset; without one, the file waits to be linked on create. */
export const attachmentUploadQuerySchema = z
  .object({
    taskId: z.uuid().optional(),
    expenseId: z.uuid().optional(),
    assetId: z.uuid().optional(),
  })
  .refine((q) => [q.taskId, q.expenseId, q.assetId].filter(Boolean).length <= 1, { message: 'Attach the file to one item at a time', path: ['expenseId'] });
export type AttachmentUploadQuery = z.infer<typeof attachmentUploadQuerySchema>;

/** Files uploaded while the item was being written (e.g. a new ticket), linked to it when it is created. */
export const attachmentIdsSchema = z.array(z.uuid()).max(ATTACHMENTS_PER_ITEM_MAX).optional();

export interface AttachmentDto {
  id: string;
  fileName: string;
  contentType: AttachmentType;
  size: number;
  /** API path of the file; fetch it with the bearer token. */
  url: string;
  uploadedBy: MemberRef | null;
  createdAt: string;
  /** The uploader, or someone who may edit the ticket, expense or asset. */
  canDelete: boolean;
}
