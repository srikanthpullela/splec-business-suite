import { Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  DOCUMENT_EXTENSIONS,
  DOCUMENT_MAX_BYTES,
  createDocumentFolderSchema,
  createDocumentLinkSchema,
  documentFileQuerySchema,
  documentListQuerySchema,
  documentUploadQuerySchema,
  documentVersionQuerySchema,
  renameDocumentFolderSchema,
  updateDocumentSchema,
  type CreateDocumentFolderInput,
  type CreateDocumentLinkInput,
  type DocumentFileQuery,
  type DocumentListQuery,
  type DocumentUploadQuery,
  type DocumentVersionQuery,
  type RenameDocumentFolderInput,
  type UpdateDocumentInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { DocumentsService, type UploadedDocument } from './documents.service';

const fileUpload = () => FileInterceptor('file', { limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 0 }, defParamCharset: 'utf8' } as never);
const fileBody = { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } };
const accepted = `${DOCUMENT_EXTENSIONS.join(', ')}; up to ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB`;
/** Shown in the browser; everything else is downloaded. */
const INLINE = /^(image\/(png|jpeg|webp|gif)|application\/pdf)$/;

@ApiTags('Documents')
@Controller('document-folders')
export class DocumentFoldersController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @RequirePermissions('documents.view')
  @ApiOperation({ summary: 'Every folder of the company (flat; build the tree from parentId)' })
  list() {
    return this.documents.folders();
  }

  @Post()
  @RequirePermissions('documents.manage')
  @ApiZodBody(createDocumentFolderSchema)
  create(@ZBody(createDocumentFolderSchema) body: CreateDocumentFolderInput) {
    return this.documents.createFolder(body);
  }

  @Patch(':id')
  @RequirePermissions('documents.manage')
  @ApiZodBody(renameDocumentFolderSchema)
  rename(@IdParam() id: string, @ZBody(renameDocumentFolderSchema) body: RenameDocumentFolderInput) {
    return this.documents.renameFolder(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('documents.manage')
  @ApiOperation({ summary: 'Delete an empty folder (409 FOLDER_NOT_EMPTY otherwise)' })
  async remove(@IdParam() id: string) {
    await this.documents.deleteFolder(id);
  }
}

@ApiTags('Documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @RequirePermissions('documents.view')
  @ApiZodQuery(documentListQuerySchema)
  list(@ZQuery(documentListQuerySchema) q: DocumentListQuery) {
    return this.documents.list(q);
  }

  @Post()
  @RequirePermissions('documents.manage')
  @UseInterceptors(fileUpload())
  @ApiOperation({ summary: `Upload a file as a new document (${accepted})` })
  @ApiConsumes('multipart/form-data')
  @ApiZodQuery(documentUploadQuerySchema)
  @ApiBody(fileBody)
  upload(@ZQuery(documentUploadQuerySchema) q: DocumentUploadQuery, @UploadedFile() file?: UploadedDocument) {
    return this.documents.upload(file, q);
  }

  @Post('links')
  @RequirePermissions('documents.manage')
  @ApiZodBody(createDocumentLinkSchema)
  @ApiOperation({ summary: 'Add a link to a document kept elsewhere (Google Drive, Dropbox, …)' })
  addLink(@ZBody(createDocumentLinkSchema) body: CreateDocumentLinkInput) {
    return this.documents.addLink(body);
  }

  @Get(':id')
  @RequirePermissions('documents.view')
  get(@IdParam() id: string) {
    return this.documents.get(id);
  }

  @Patch(':id')
  @RequirePermissions('documents.manage')
  @ApiZodBody(updateDocumentSchema)
  update(@IdParam() id: string, @ZBody(updateDocumentSchema) body: UpdateDocumentInput) {
    return this.documents.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('documents.manage')
  @ApiOperation({ summary: 'Delete a document with all its versions' })
  async remove(@IdParam() id: string) {
    await this.documents.remove(id);
  }

  @Post(':id/versions')
  @RequirePermissions('documents.manage')
  @UseInterceptors(fileUpload())
  @ApiOperation({ summary: `Upload a new version of a file document (${accepted})` })
  @ApiConsumes('multipart/form-data')
  @ApiZodQuery(documentVersionQuerySchema)
  @ApiBody(fileBody)
  addVersion(@IdParam() id: string, @ZQuery(documentVersionQuerySchema) q: DocumentVersionQuery, @UploadedFile() file?: UploadedDocument) {
    return this.documents.addVersion(id, file, q.note);
  }

  @Delete(':id/versions/:number')
  @RequirePermissions('documents.manage')
  @ApiOperation({ summary: 'Delete an older version to free space (409 CURRENT_VERSION for the latest)' })
  deleteVersion(@IdParam() id: string, @Param('number', ParseIntPipe) number: number) {
    return this.documents.deleteVersion(id, number);
  }

  @Get(':id/file')
  @RequirePermissions('documents.view')
  @ApiZodQuery(documentFileQuerySchema)
  @ApiOperation({ summary: 'The file (the latest version unless ?version=); PDFs and images inline, others as a download' })
  async file(@IdParam() id: string, @ZQuery(documentFileQuerySchema) q: DocumentFileQuery, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.documents.file(id, q.version);
    // A numbered version never changes; "the latest" does.
    res.setHeader('Cache-Control', q.version ? 'private, max-age=31536000, immutable' : 'private, no-cache');
    const ascii = file.fileName.replace(/[^\x20-\x7e]|"/g, '_');
    return new StreamableFile(file.data, {
      type: file.contentType,
      length: file.size,
      disposition: `${INLINE.test(file.contentType) ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }
}
