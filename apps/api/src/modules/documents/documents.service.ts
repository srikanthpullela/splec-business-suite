import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  documentFileUrl,
  type CreateDocumentFolderInput,
  type CreateDocumentLinkInput,
  type DocumentDetailDto,
  type DocumentDto,
  type DocumentFolderDto,
  type DocumentListQuery,
  type DocumentUploadQuery,
  type DocumentVersionDto,
  type Paginated,
  type RenameDocumentFolderInput,
  type UpdateDocumentInput,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, notFound } from '../../core/errors/app-errors';
import { cleanName, sniffDocumentType, type SniffedFile } from '../../core/files/file-types';
import { assertStorageRoom } from '../../core/files/storage';

const SORTABLE = ['name', 'updatedAt', 'createdAt', 'size'] as const;
/** Folders can be nested this deep. */
const MAX_DEPTH = 6;

export interface UploadedDocument {
  buffer: Buffer;
  originalname?: string;
}

const documentInclude = {
  client: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
  createdBy: { include: memberInclude },
  updatedBy: { include: memberInclude },
} satisfies Prisma.DocumentInclude;
type DocumentRow = Prisma.DocumentGetPayload<{ include: typeof documentInclude }>;

/** Everything about a version but its bytes. */
const versionSelect = {
  id: true,
  number: true,
  fileName: true,
  contentType: true,
  size: true,
  note: true,
  createdAt: true,
  uploadedBy: { include: memberInclude },
} satisfies Prisma.DocumentVersionSelect;
type VersionRow = Prisma.DocumentVersionGetPayload<{ select: typeof versionSelect }>;

const folderInclude = { createdBy: { include: memberInclude }, _count: { select: { documents: true, children: true } } } satisfies Prisma.DocumentFolderInclude;
type FolderRow = Prisma.DocumentFolderGetPayload<{ include: typeof folderInclude }>;

function toDocumentDto(d: DocumentRow): DocumentDto {
  const file = d.kind === 'FILE' && d.currentVersion > 0;
  return {
    id: d.id,
    name: d.name,
    description: d.description,
    kind: d.kind,
    folderId: d.folderId,
    url: d.kind === 'LINK' ? d.url : null,
    version: file ? d.currentVersion : null,
    fileName: d.fileName,
    contentType: d.contentType,
    size: d.size,
    fileUrl: file ? documentFileUrl(d.id, d.currentVersion) : null,
    client: d.client,
    project: d.project,
    createdBy: toMemberRef(d.createdBy),
    updatedBy: toMemberRef(d.updatedBy),
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

function toVersionDto(documentId: string, v: VersionRow): DocumentVersionDto {
  return {
    id: v.id,
    number: v.number,
    fileName: v.fileName,
    contentType: v.contentType,
    size: v.size,
    note: v.note,
    uploadedBy: toMemberRef(v.uploadedBy),
    createdAt: v.createdAt.toISOString(),
    fileUrl: documentFileUrl(documentId, v.number),
  };
}

function toFolderDto(f: FolderRow): DocumentFolderDto {
  return {
    id: f.id,
    name: f.name,
    parentId: f.parentId,
    documentCount: f._count.documents,
    folderCount: f._count.children,
    createdBy: toMemberRef(f.createdBy),
    createdAt: f.createdAt.toISOString(),
  };
}

const unsupported = () =>
  new BadRequestException({ message: 'Upload a PDF, image, Word, Excel, PowerPoint, OpenDocument, text, CSV or ZIP file', code: 'UNSUPPORTED_FILE' });

/** The company's documents: files with versions and links, in folders. Owners and admins by default. */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  // ─────────────────────────── Folders ───────────────────────────

  folders(): Promise<DocumentFolderDto[]> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) =>
      (await tx.documentFolder.findMany({ where: { tenantId }, include: folderInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }] })).map(toFolderDto),
    );
  }

  createFolder(input: CreateDocumentFolderInput): Promise<DocumentFolderDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const parentId = input.parentId ?? null;
      if (parentId) await this.assertRoomForChild(tx, tenantId, parentId);
      await this.assertFreeName(tx, tenantId, parentId, input.name);
      const row = await tx.documentFolder.create({ data: { tenantId, parentId, name: input.name, createdById: auth.membershipId }, include: folderInclude });
      await this.audit.record(tx, { action: 'document_folder.created', entityType: 'document_folder', entityId: row.id, summary: `Created folder '${row.name}'` });
      return toFolderDto(row);
    });
  }

  renameFolder(id: string, input: RenameDocumentFolderInput): Promise<DocumentFolderDto> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) => {
      const folder = assertFound(await tx.documentFolder.findFirst({ where: { id, tenantId } }), 'Folder');
      if (folder.name !== input.name) await this.assertFreeName(tx, tenantId, folder.parentId, input.name, id);
      const row = await tx.documentFolder.update({ where: { id }, data: { name: input.name }, include: folderInclude });
      if (folder.name !== input.name) {
        await this.audit.record(tx, { action: 'document_folder.renamed', entityType: 'document_folder', entityId: id, summary: `Renamed folder '${folder.name}' to '${row.name}'` });
      }
      return toFolderDto(row);
    });
  }

  /** Only empty folders: nothing is ever deleted by accident with its folder. */
  deleteFolder(id: string): Promise<void> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) => {
      const folder = assertFound(await tx.documentFolder.findFirst({ where: { id, tenantId }, include: folderInclude }), 'Folder');
      if (folder._count.documents || folder._count.children) throw conflict('This folder isn’t empty. Move or delete what’s inside first.', 'FOLDER_NOT_EMPTY');
      await tx.documentFolder.delete({ where: { id } });
      await this.audit.record(tx, { action: 'document_folder.deleted', entityType: 'document_folder', entityId: id, summary: `Deleted folder '${folder.name}'` });
    });
  }

  // ─────────────────────────── Documents ───────────────────────────

  list(q: DocumentListQuery): Promise<Paginated<DocumentDto>> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) => {
      const and: Prisma.DocumentWhereInput[] = [{ tenantId }];
      if (q.folderId) and.push({ folderId: q.folderId === 'root' ? null : q.folderId });
      if (q.q) {
        const contains = { contains: q.q, mode: 'insensitive' as const };
        and.push({ OR: [{ name: contains }, { description: contains }, { fileName: contains }, { url: contains }] });
      }
      if (q.clientId) and.push({ clientId: q.clientId });
      if (q.projectId) and.push({ projectId: q.projectId });
      if (q.kind) and.push({ kind: q.kind });
      const where = { AND: and };
      const [rows, total] = await Promise.all([
        tx.document.findMany({ where, include: documentInclude, orderBy: [orderBy(q.sort, SORTABLE, { name: 'asc' }), { id: 'asc' }], ...pageArgs(q) }),
        tx.document.count({ where }),
      ]);
      return paginated(rows.map(toDocumentDto), total, q);
    });
  }

  get(id: string): Promise<DocumentDetailDto> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant((tx) => this.detail(tx, tenantId, id));
  }

  upload(file: UploadedDocument | undefined, q: DocumentUploadQuery): Promise<DocumentDetailDto> {
    const auth = requireAuth();
    const { upload, type } = this.sniff(file);
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      await this.assertPlace(tx, tenantId, q.folderId, q.clientId, q.projectId);
      await assertStorageRoom(tx, tenantId, upload.buffer.length);
      const fileName = cleanName(upload.originalname, type.ext, 'document');
      const doc = await tx.document.create({
        data: {
          tenantId,
          folderId: q.folderId ?? null,
          kind: 'FILE',
          name: fileName.slice(0, -(type.ext.length + 1)),
          currentVersion: 1,
          fileName,
          contentType: type.type,
          size: upload.buffer.length,
          clientId: q.clientId ?? null,
          projectId: q.projectId ?? null,
          createdById: auth.membershipId,
          updatedById: auth.membershipId,
        },
      });
      await this.storeVersion(tx, auth, doc.id, 1, upload, type, fileName, null);
      await this.audit.record(tx, { action: 'document.uploaded', entityType: 'document', entityId: doc.id, summary: `Uploaded '${fileName}'` });
      return this.detail(tx, tenantId, doc.id);
    });
  }

  addLink(input: CreateDocumentLinkInput): Promise<DocumentDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.assertPlace(tx, tenantId, input.folderId, input.clientId, input.projectId);
      const doc = await tx.document.create({
        data: {
          tenantId,
          folderId: input.folderId ?? null,
          kind: 'LINK',
          name: input.name,
          description: input.description ?? null,
          url: input.url,
          clientId: input.clientId ?? null,
          projectId: input.projectId ?? null,
          createdById: auth.membershipId,
          updatedById: auth.membershipId,
        },
      });
      await this.audit.record(tx, { action: 'document.link_added', entityType: 'document', entityId: doc.id, summary: `Added link '${doc.name}'` });
      return this.detail(tx, tenantId, doc.id);
    });
  }

  update(id: string, input: UpdateDocumentInput): Promise<DocumentDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = assertFound(await tx.document.findFirst({ where: { id, tenantId } }), 'Document');
      if (input.url !== undefined && before.kind !== 'LINK') throw new BadRequestException({ message: 'Only links have a web address', code: 'NOT_A_LINK' });
      await this.assertPlace(tx, tenantId, input.folderId, input.clientId, input.projectId);
      const data: Prisma.DocumentUncheckedUpdateInput = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.folderId !== undefined && { folderId: input.folderId }),
        ...(input.clientId !== undefined && { clientId: input.clientId }),
        ...(input.projectId !== undefined && { projectId: input.projectId }),
        ...(input.url !== undefined && { url: input.url }),
      };
      const changes = AuditService.diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (Object.keys(changes).length) {
        const row = await tx.document.update({ where: { id }, data: { ...data, updatedById: auth.membershipId } });
        await this.audit.record(tx, {
          action: 'document.updated',
          entityType: 'document',
          entityId: id,
          summary: Object.keys(changes).join() === 'folderId' ? `Moved '${row.name}'` : `Updated '${row.name}'`,
          changes: changes as Prisma.InputJsonValue,
        });
      }
      return this.detail(tx, tenantId, id);
    });
  }

  remove(id: string): Promise<void> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) => {
      const doc = assertFound(await tx.document.findFirst({ where: { id, tenantId } }), 'Document');
      await tx.document.delete({ where: { id } });
      await this.audit.record(tx, {
        action: 'document.deleted',
        entityType: 'document',
        entityId: id,
        summary: doc.kind === 'LINK' ? `Deleted link '${doc.name}'` : `Deleted '${doc.fileName ?? doc.name}'`,
      });
    });
  }

  // ─────────────────────────── Versions ───────────────────────────

  addVersion(id: string, file: UploadedDocument | undefined, note: string | undefined): Promise<DocumentDetailDto> {
    const auth = requireAuth();
    const { upload, type } = this.sniff(file);
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const doc = assertFound(await tx.document.findFirst({ where: { id, tenantId }, select: { kind: true, name: true } }), 'Document');
      if (doc.kind !== 'FILE') throw conflict('Links don’t have versions', 'NOT_A_FILE');
      await assertStorageRoom(tx, tenantId, upload.buffer.length);
      // The row lock taken by this UPDATE serialises concurrent uploads of new versions.
      const { currentVersion: number } = await tx.document.update({ where: { id }, data: { currentVersion: { increment: 1 } }, select: { currentVersion: true } });
      const fileName = cleanName(upload.originalname, type.ext, doc.name);
      await this.storeVersion(tx, auth, id, number, upload, type, fileName, note?.trim() || null);
      await tx.document.update({ where: { id }, data: { fileName, contentType: type.type, size: upload.buffer.length, updatedById: auth.membershipId } });
      await this.audit.record(tx, { action: 'document.version_added', entityType: 'document', entityId: id, summary: `Uploaded version ${number} of '${doc.name}'` });
      return this.detail(tx, tenantId, id);
    });
  }

  /** Frees space taken by an old version; the latest stays (delete the document to remove it). */
  deleteVersion(id: string, number: number): Promise<DocumentDetailDto> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) => {
      const doc = assertFound(await tx.document.findFirst({ where: { id, tenantId }, select: { name: true, currentVersion: true } }), 'Document');
      const version = assertFound(await tx.documentVersion.findFirst({ where: { tenantId, documentId: id, number }, select: { id: true } }), 'Version');
      if (number === doc.currentVersion) throw conflict('This is the latest version. Upload a newer one first, or delete the document.', 'CURRENT_VERSION');
      await tx.documentVersion.delete({ where: { id: version.id } });
      await this.audit.record(tx, { action: 'document.version_deleted', entityType: 'document', entityId: id, summary: `Deleted version ${number} of '${doc.name}'` });
      return this.detail(tx, tenantId, id);
    });
  }

  /** A version's bytes (the latest when `version` is omitted). */
  file(id: string, version?: number): Promise<{ data: Buffer; contentType: string; size: number; fileName: string }> {
    const tenantId = requireAuth().tenantId!;
    return this.db.tenant(async (tx) => {
      const doc = assertFound(await tx.document.findFirst({ where: { id, tenantId }, select: { kind: true, currentVersion: true } }), 'Document');
      if (doc.kind !== 'FILE') throw notFound('File');
      const v = assertFound(
        await tx.documentVersion.findFirst({ where: { tenantId, documentId: id, number: version ?? doc.currentVersion }, select: { data: true, contentType: true, size: true, fileName: true } }),
        'Version',
      );
      return { data: Buffer.from(v.data), contentType: v.contentType, size: v.size, fileName: v.fileName };
    });
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private sniff(file: UploadedDocument | undefined): { upload: UploadedDocument; type: SniffedFile } {
    if (!file?.buffer?.length) throw new BadRequestException({ message: 'Choose a file to upload', code: 'FILE_REQUIRED' });
    const type = sniffDocumentType(file.buffer, file.originalname);
    if (!type) throw unsupported();
    return { upload: file, type };
  }

  private async storeVersion(tx: Tx, auth: AuthContext, documentId: string, number: number, file: UploadedDocument, type: SniffedFile, fileName: string, note: string | null) {
    await tx.documentVersion.create({
      data: {
        tenantId: auth.tenantId!,
        documentId,
        number,
        fileName,
        contentType: type.type,
        size: file.buffer.length,
        data: new Uint8Array(file.buffer),
        note,
        uploadedById: auth.membershipId,
      },
    });
  }

  private async detail(tx: Tx, tenantId: string, id: string): Promise<DocumentDetailDto> {
    const row = assertFound(await tx.document.findFirst({ where: { id, tenantId }, include: documentInclude }), 'Document');
    const versions = row.kind === 'FILE' ? await tx.documentVersion.findMany({ where: { tenantId, documentId: id }, select: versionSelect, orderBy: { number: 'desc' } }) : [];
    return { ...toDocumentDto(row), versions: versions.map((v) => toVersionDto(id, v)) };
  }

  /** The folder, client and project a document goes in exist in this company. */
  private async assertPlace(tx: Tx, tenantId: string, folderId?: string | null, clientId?: string | null, projectId?: string | null) {
    if (folderId) assertFound(await tx.documentFolder.findFirst({ where: { id: folderId, tenantId }, select: { id: true } }), 'Folder');
    if (clientId && !(await tx.client.findFirst({ where: { id: clientId, tenantId, deletedAt: null }, select: { id: true } }))) {
      throw new BadRequestException({ message: 'Client not found', code: 'INVALID_CLIENT', details: [{ path: 'clientId', message: 'Not a client of this company' }] });
    }
    if (projectId && !(await tx.project.findFirst({ where: { id: projectId, tenantId, deletedAt: null }, select: { id: true } }))) {
      throw new BadRequestException({ message: 'Project not found', code: 'INVALID_PROJECT', details: [{ path: 'projectId', message: 'Not a project of this company' }] });
    }
  }

  private async assertFreeName(tx: Tx, tenantId: string, parentId: string | null, name: string, exceptId?: string) {
    const clash = await tx.documentFolder.findFirst({
      where: { tenantId, parentId, name: { equals: name, mode: 'insensitive' }, ...(exceptId && { NOT: { id: exceptId } }) },
      select: { id: true },
    });
    if (clash) throw conflict(`There is already a folder called '${name}' here`, 'FOLDER_EXISTS');
  }

  /** The parent exists and isn't nested too deep for another level. */
  private async assertRoomForChild(tx: Tx, tenantId: string, parentId: string) {
    let depth = 1;
    let current: string | null = parentId;
    while (current) {
      const folder: { parentId: string | null } = assertFound(await tx.documentFolder.findFirst({ where: { id: current, tenantId }, select: { parentId: true } }), 'Folder');
      current = folder.parentId;
      if (++depth > MAX_DEPTH) throw new BadRequestException({ message: `Folders can be nested up to ${MAX_DEPTH} levels`, code: 'FOLDER_TOO_DEEP' });
    }
  }
}
