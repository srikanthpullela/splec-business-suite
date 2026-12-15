import { z } from 'zod';
import type { MemberRef } from '../types';
import { listQuerySchema, optionalText, uuidSchema } from './common';

// Documents: the company's files and links (contracts, policies, templates…) in folders, with versions.
// Files are stored with the company's data and count toward its file storage.

/** Largest file the API accepts. */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** File types the API accepts (checked by their bytes, not their names). */
export const DOCUMENT_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'doc', 'xls', 'ppt', 'txt', 'csv', 'md', 'zip'] as const;
export const DOCUMENT_KINDS = ['FILE', 'LINK'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const documentFileUrl = (id: string, version?: number) => `/api/v1/documents/${id}/file${version ? `?version=${version}` : ''}`;

const emptyToNull = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? null : v), schema.optional().nullable());
const folderName = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(100)
  .refine((v) => !/[\\/]/.test(v), 'Folder names can’t contain / or \\');
const documentName = z.string().trim().min(1, 'Name is required').max(200);
const webUrl = z
  .string()
  .trim()
  .max(2000)
  .regex(/^https?:\/\/\S+$/i, 'Enter a full web address starting with https://, e.g. a Google Drive link');

export const createDocumentFolderSchema = z.object({
  name: folderName,
  /** Inside this folder; at the top when empty. */
  parentId: emptyToNull(uuidSchema),
});
export type CreateDocumentFolderInput = z.output<typeof createDocumentFolderSchema>;

export const renameDocumentFolderSchema = z.object({ name: folderName });
export type RenameDocumentFolderInput = z.output<typeof renameDocumentFolderSchema>;

/** Where an uploaded file goes. */
export const documentUploadQuerySchema = z.object({
  folderId: uuidSchema.optional(),
  clientId: uuidSchema.optional(),
  projectId: uuidSchema.optional(),
});
export type DocumentUploadQuery = z.output<typeof documentUploadQuerySchema>;

export const createDocumentLinkSchema = z.object({
  name: documentName,
  url: webUrl,
  description: optionalText(1000),
  folderId: emptyToNull(uuidSchema),
  clientId: emptyToNull(uuidSchema),
  projectId: emptyToNull(uuidSchema),
});
export type CreateDocumentLinkInput = z.output<typeof createDocumentLinkSchema>;
export type CreateDocumentLinkForm = z.input<typeof createDocumentLinkSchema>;

export const updateDocumentSchema = z
  .object({
    name: documentName,
    description: optionalText(1000),
    /** Move it; `null` for the top level. */
    folderId: emptyToNull(uuidSchema),
    clientId: emptyToNull(uuidSchema),
    projectId: emptyToNull(uuidSchema),
    /** Links only. */
    url: webUrl,
  })
  .partial();
export type UpdateDocumentInput = z.output<typeof updateDocumentSchema>;
export type UpdateDocumentForm = z.input<typeof updateDocumentSchema>;

export const documentVersionQuerySchema = z.object({
  /** What changed, e.g. "Signed copy". */
  note: z.string().trim().max(300).optional(),
});
export type DocumentVersionQuery = z.output<typeof documentVersionQuerySchema>;

export const documentFileQuerySchema = z.object({ version: z.coerce.number().int().min(1).optional() });
export type DocumentFileQuery = z.output<typeof documentFileQuerySchema>;

export const documentListQuerySchema = listQuerySchema.extend({
  /** A folder's id, or `root` for documents not in a folder; all folders when omitted. */
  folderId: z.union([uuidSchema, z.literal('root')]).optional(),
  clientId: uuidSchema.optional(),
  projectId: uuidSchema.optional(),
  kind: z.enum(DOCUMENT_KINDS).optional(),
});
export type DocumentListQuery = z.output<typeof documentListQuerySchema>;

// ───────────────────────────── DTOs ─────────────────────────────

export interface DocumentFolderDto {
  id: string;
  name: string;
  parentId: string | null;
  documentCount: number;
  folderCount: number;
  createdBy: MemberRef | null;
  createdAt: string;
}

export interface DocumentDto {
  id: string;
  name: string;
  description: string | null;
  kind: DocumentKind;
  folderId: string | null;
  /** Links only. */
  url: string | null;
  /** Files only: the latest version. */
  version: number | null;
  fileName: string | null;
  contentType: string | null;
  size: number | null;
  /** API path of the latest version; fetch it with the bearer token. */
  fileUrl: string | null;
  client: { id: string; name: string } | null;
  project: { id: string; code: string; name: string } | null;
  createdBy: MemberRef | null;
  updatedBy: MemberRef | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersionDto {
  id: string;
  number: number;
  fileName: string;
  contentType: string;
  size: number;
  note: string | null;
  uploadedBy: MemberRef | null;
  createdAt: string;
  fileUrl: string;
}

export interface DocumentDetailDto extends DocumentDto {
  /** Newest first. */
  versions: DocumentVersionDto[];
}
