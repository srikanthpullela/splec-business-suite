import { API_BASE, ApiError, getAccessToken, refreshAccessToken } from './api';

// Uploaded files (idea images, attachments) are served to signed-in users only, so they are fetched
// with the bearer token and shown through object URLs (a plain <img src> cannot send the token).

const objectUrls = new Map<string, Promise<string>>();

/** `/api/v1/…` paths and paths relative to the API (`/attachments/…`) both work. */
const toUrl = (path: string) => (path.startsWith(API_BASE) ? path : `${API_BASE}${path}`);

export async function fetchProtectedFile(path: string): Promise<Blob> {
  const send = () => {
    const token = getAccessToken();
    return fetch(toUrl(path), { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'include' });
  };
  let res = await send();
  if (res.status === 401 && (await refreshAccessToken())) res = await send();
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? 'This file is no longer available.' : 'The file could not be loaded.');
  return res.blob();
}

/** Object URL for a protected file, fetched once per page load. */
export function protectedObjectUrl(path: string): Promise<string> {
  const key = toUrl(path);
  let url = objectUrls.get(key);
  if (!url) {
    url = fetchProtectedFile(key).then((blob) => URL.createObjectURL(blob));
    url.catch(() => objectUrls.delete(key));
    objectUrls.set(key, url);
  }
  return url;
}

/** Reuses the local copy of a file the user just uploaded instead of downloading it again. */
export function primeProtectedObjectUrl(path: string, blob: Blob) {
  objectUrls.set(toUrl(path), Promise.resolve(URL.createObjectURL(blob)));
}

/** Opens a protected file (e.g. a PDF) in a new tab. */
export async function openProtectedFile(path: string) {
  const tab = window.open('', '_blank');
  try {
    const url = await protectedObjectUrl(path);
    if (tab) tab.location.href = url;
    else window.location.assign(url);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

/** Saves a protected file under its name. */
export async function downloadProtectedFile(path: string, fileName: string) {
  const a = document.createElement('a');
  a.href = await protectedObjectUrl(path);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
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

/** Files in a paste or drop (screenshots copied to the clipboard arrive as files too). */
export function filesFrom(data: DataTransfer | null): File[] {
  return data ? [...data.files] : [];
}

export function formatBytes(bytes: number): string {
  const MB = 1024 * 1024;
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * MB) return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
  return `${(bytes / (1024 * MB)).toFixed(1)} GB`;
}
