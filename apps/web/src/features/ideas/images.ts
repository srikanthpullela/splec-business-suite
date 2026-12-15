import { IDEA_IMAGE_MAX_BYTES, IDEA_IMAGE_TYPES, type IdeaImageDto } from '@splec/shared';
import { api, ApiError } from '@/lib/api';
import { primeProtectedObjectUrl, protectedObjectUrl, shrinkImage } from '@/lib/files';

/** Object URL for an uploaded idea image (fetched once per page load). */
export function ideaImageObjectUrl(id: string): Promise<string> {
  return protectedObjectUrl(`/idea-images/${id}`);
}

export function isSupportedImage(file: File) {
  return (IDEA_IMAGE_TYPES as readonly string[]).includes(file.type);
}

/** Shrinks and uploads an image; returns the markdown URL. The local copy is reused for display. */
export async function uploadIdeaImage(file: File): Promise<IdeaImageDto> {
  if (!isSupportedImage(file)) throw new ApiError(400, 'Only PNG, JPEG, WebP and GIF images can be added.');
  const blob = await shrinkImage(file);
  if (blob.size > IDEA_IMAGE_MAX_BYTES) {
    throw new ApiError(413, `“${file.name}” is larger than ${IDEA_IMAGE_MAX_BYTES / 1024 / 1024} MB even after shrinking it. Try a smaller image.`);
  }
  const form = new FormData();
  form.append('file', blob, file.name || 'image');
  const image = await api.post<IdeaImageDto>('/idea-images', form);
  primeProtectedObjectUrl(`/idea-images/${image.id}`, blob);
  return image;
}
