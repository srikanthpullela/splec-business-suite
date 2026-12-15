import type { AttachmentType, IdeaImageType } from '@splec/shared';

const ascii = (buf: Uint8Array, from: number, to: number) => String.fromCharCode(...buf.subarray(from, to));

/**
 * The image type from the file's first bytes: the declared content type and file name are never
 * trusted, so a renamed HTML or SVG file cannot be served back as an "image". SVG is never accepted.
 */
export function sniffImageType(buf: Uint8Array): IdeaImageType | null {
  if (buf.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => buf[i] === b)) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && ['GIF87a', 'GIF89a'].includes(ascii(buf, 0, 6))) return 'image/gif';
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** An image (as above) or a PDF, from the file's first bytes; null for anything else. */
export function sniffAttachmentType(buf: Uint8Array): AttachmentType | null {
  return sniffImageType(buf) ?? (buf.length >= 5 && ascii(buf, 0, 5) === '%PDF-' ? 'application/pdf' : null);
}

export const FILE_EXTENSIONS: Record<AttachmentType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

/** A safe display name for an uploaded file, with the extension that matches its real type. */
export function cleanFileName(name: string | undefined, type: AttachmentType): string {
  const base = (name ?? '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .slice(0, 120)
    .trim();
  return `${base || (type === 'application/pdf' ? 'document' : 'image')}.${FILE_EXTENSIONS[type]}`;
}
