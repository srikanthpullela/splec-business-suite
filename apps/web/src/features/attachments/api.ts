import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, type AttachmentDto } from '@splec/shared';
import { api, ApiError } from '@/lib/api';
import { primeProtectedObjectUrl, shrinkImage } from '@/lib/files';

export type AttachmentTarget = { taskId: string } | { expenseId: string } | { assetId: string };

export function isAttachable(file: File) {
  return (ATTACHMENT_TYPES as readonly string[]).includes(file.type);
}

/**
 * Uploads a screenshot, photo or PDF onto a ticket, expense or asset, or (without a target) for one that is
 * still being written; pass the returned ids as `attachmentIds` when creating it. Images are shrunk first.
 */
export async function uploadAttachment(file: File, target?: AttachmentTarget): Promise<AttachmentDto> {
  if (!isAttachable(file)) throw new ApiError(400, 'Only images (PNG, JPEG, WebP, GIF) and PDFs can be attached.');
  const image = file.type.startsWith('image/');
  const blob = image ? await shrinkImage(file) : file;
  if (blob.size > ATTACHMENT_MAX_BYTES) {
    throw new ApiError(413, `“${file.name}” is larger than ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB${image ? ' even after shrinking it' : ''}.`);
  }
  const form = new FormData();
  form.append('file', blob, file.name || (image ? 'screenshot.png' : 'document.pdf'));
  const attachment = await api.post<AttachmentDto>('/attachments', form, target ? { query: target } : undefined);
  primeProtectedObjectUrl(attachment.url, blob);
  return attachment;
}

export function deleteAttachment(id: string) {
  return api.delete(`/attachments/${id}`);
}
