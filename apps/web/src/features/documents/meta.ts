import { FileArchive, FileImage, FileSpreadsheet, FileText, Link2, Presentation, type LucideIcon } from 'lucide-react';
import type { DocumentDto, DocumentFolderDto } from '@splec/shared';

type Kind = Pick<DocumentDto, 'kind' | 'contentType'>;

export function documentIcon(d: Kind): LucideIcon {
  if (d.kind === 'LINK') return Link2;
  const t = d.contentType ?? '';
  if (t.startsWith('image/')) return FileImage;
  if (/spreadsheet|ms-excel|text\/csv/.test(t)) return FileSpreadsheet;
  if (/presentation|powerpoint/.test(t)) return Presentation;
  if (t === 'application/zip') return FileArchive;
  return FileText;
}

/** "PDF", "DOCX", "Link"… */
export function documentTypeLabel(d: Pick<DocumentDto, 'kind' | 'fileName'>): string {
  if (d.kind === 'LINK') return 'Link';
  return d.fileName?.split('.').pop()?.toUpperCase() ?? 'File';
}

export const isPreviewImage = (contentType: string | null) => /^image\/(png|jpeg|webp|gif)$/.test(contentType ?? '');
/** PDFs and images open in a browser tab; other files are downloaded. */
export const opensInBrowser = (contentType: string | null) => isPreviewImage(contentType) || contentType === 'application/pdf';

export function linkHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** The folders from the top down to `id`. */
export function folderPath(folders: DocumentFolderDto[], id: string | null | undefined): DocumentFolderDto[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: DocumentFolderDto[] = [];
  let current = id ? byId.get(id) : undefined;
  while (current && path.length < 20) {
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return path;
}

export const folderLabel = (folders: DocumentFolderDto[], id: string | null | undefined) =>
  folderPath(folders, id)
    .map((f) => f.name)
    .join(' / ');

/** Every folder as "Contracts / Zenith", sorted, for move pickers. */
export function folderOptions(folders: DocumentFolderDto[]): { value: string; label: string }[] {
  return folders.map((f) => ({ value: f.id, label: folderLabel(folders, f.id) })).sort((a, b) => a.label.localeCompare(b.label));
}
