import { IDEA_IMAGE_MAX_BYTES, IDEA_IMAGE_TYPES, type IdeaImageDto } from '@splec/shared';
import { api, API_BASE, ApiError, getAccessToken, refreshAccessToken } from '@/lib/api';

// Idea images are served by the API to signed-in directors only, so they are fetched with the
// bearer token and shown through object URLs (a plain <img src> cannot send the token).

const objectUrls = new Map<string, Promise<string>>();

async function fetchImage(id: string): Promise<Blob> {
  const send = () => {
    const token = getAccessToken();
    return fetch(`${API_BASE}/idea-images/${id}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'include' });
  };
  let res = await send();
  if (res.status === 401 && (await refreshAccessToken())) res = await send();
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? 'This image is no longer available.' : 'The image could not be loaded.');
  return res.blob();
}

/** Object URL for an uploaded idea image (fetched once per page load). */
export function ideaImageObjectUrl(id: string): Promise<string> {
  let url = objectUrls.get(id);
  if (!url) {
    url = fetchImage(id).then((blob) => URL.createObjectURL(blob));
    url.catch(() => objectUrls.delete(id));
    objectUrls.set(id, url);
  }
  return url;
}

const MAX_DIMENSION = 2000;
/** Smaller photos and screenshots are uploaded untouched. */
const SHRINK_ABOVE_BYTES = 700 * 1024;

/** Scales big images down to 2000 px and re-encodes them as WebP; GIFs (animation) and small images are left as they are. */
export async function shrinkImage(file: File): Promise<Blob> {
  if (file.type === 'image/gif' || typeof createImageBitmap !== 'function') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= SHRINK_ABOVE_BYTES) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
  if (!blob || (scale === 1 && blob.size >= file.size)) return file;
  return blob;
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
  objectUrls.set(image.id, Promise.resolve(URL.createObjectURL(blob)));
  return image;
}
