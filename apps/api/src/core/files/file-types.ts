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
  return cleanName(name, FILE_EXTENSIONS[type], type === 'application/pdf' ? 'document' : 'image');
}

/** A safe file name ending in `.ext`: no path, control or reserved characters, at most 120 characters before the extension. */
export function cleanName(name: string | undefined, ext: string, fallback = 'file'): string {
  const base = (name ?? '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .slice(0, 120)
    .trim();
  return `${base || fallback}.${ext}`;
}

// Documents also accept office files, archives and plain text. Containers are recognised by their first
// bytes and told apart by extension; anything else (HTML, SVG, scripts, programs) is refused.
const ZIP_TYPES: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  zip: 'application/zip',
};
/** Old Office formats share one container with installers (.msi), so only these extensions pass. */
const OLE_TYPES: Record<string, string> = { doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint' };
const TEXT_TYPES: Record<string, string> = { txt: 'text/plain', csv: 'text/csv', md: 'text/markdown' };

export interface SniffedFile {
  type: string;
  ext: string;
}

/** What a document upload really is, from its bytes (and, for containers and text, its extension). */
export function sniffDocumentType(buf: Uint8Array, fileName: string | undefined): SniffedFile | null {
  const media = sniffAttachmentType(buf);
  if (media) return { type: media, ext: FILE_EXTENSIONS[media] };
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(fileName ?? '')?.[1]?.toLowerCase() ?? '';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return ZIP_TYPES[ext] ? { type: ZIP_TYPES[ext], ext } : { type: ZIP_TYPES.zip, ext: 'zip' };
  }
  if (buf.length >= 8 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => buf[i] === b)) {
    return OLE_TYPES[ext] ? { type: OLE_TYPES[ext], ext } : null;
  }
  if (TEXT_TYPES[ext] && isPlainText(buf)) return { type: TEXT_TYPES[ext], ext };
  return null;
}

/** UTF-8 text without NUL bytes that doesn't start like markup. */
function isPlainText(buf: Uint8Array): boolean {
  if (!buf.length || buf.includes(0)) return false;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return false;
  }
  return !text.replace(/^\uFEFF/, '').trimStart().startsWith('<');
}
