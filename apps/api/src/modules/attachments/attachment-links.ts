import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { attachmentUrl, type AttachmentDto, type AttachmentType } from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import type { AuthContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/db.service';

// Helpers other modules use to show and link attachments without depending on AttachmentsModule.

/** Everything but the file's bytes. */
export const attachmentListSelect = {
  id: true,
  fileName: true,
  contentType: true,
  size: true,
  createdAt: true,
  uploadedById: true,
  uploadedBy: { include: memberInclude },
} satisfies Prisma.AttachmentSelect;
export type AttachmentListRow = Prisma.AttachmentGetPayload<{ select: typeof attachmentListSelect }>;

export const attachmentOrder = [{ createdAt: 'asc' }, { id: 'asc' }] satisfies Prisma.AttachmentOrderByWithRelationInput[];

/**
 * `manage`: may delete anyone's files on the item (e.g. can edit the ticket). `own` (default true):
 * uploaders may delete their own files; false when the item is locked (an approved expense).
 */
export function toAttachmentDto(auth: AuthContext, row: AttachmentListRow, rights: { manage: boolean; own?: boolean }): AttachmentDto {
  const mine = !!auth.membershipId && row.uploadedById === auth.membershipId;
  return {
    id: row.id,
    fileName: row.fileName,
    contentType: row.contentType as AttachmentType,
    size: row.size,
    url: attachmentUrl(row.id),
    uploadedBy: toMemberRef(row.uploadedBy),
    createdAt: row.createdAt.toISOString(),
    canDelete: rights.manage || (mine && rights.own !== false),
  };
}

export type AttachmentTarget = { taskId: string } | { expenseId: string } | { assetId: string };

/** Not yet linked to anything: uploaded while a new ticket, expense or asset was being written. */
export const pendingAttachment = { taskId: null, expenseId: null, assetId: null } as const;

/** Links files the current user uploaded while writing a new ticket, expense or asset to it, once it exists. */
export async function linkPendingAttachments(tx: Tx, auth: AuthContext, ids: string[] | undefined, target: AttachmentTarget) {
  const unique = [...new Set(ids ?? [])];
  if (!unique.length) return;
  const { count } = await tx.attachment.updateMany({
    where: { tenantId: auth.tenantId!, id: { in: unique }, uploadedById: auth.membershipId, ...pendingAttachment },
    data: target,
  });
  if (count !== unique.length) {
    throw new BadRequestException({ message: 'Some attached files are no longer available. Attach them again.', code: 'INVALID_ATTACHMENT' });
  }
}
