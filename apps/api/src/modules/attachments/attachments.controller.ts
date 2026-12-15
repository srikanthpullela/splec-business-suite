import { Controller, Delete, Get, Header, HttpCode, Post, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, attachmentUploadQuerySchema, type AttachmentUploadQuery } from '@splec/shared';
import { RequireAnyPermission } from '../../core/auth/auth.decorators';
import { ApiZodQuery, IdParam, ZQuery } from '../../core/validation/zod';
import { AttachmentsService, type UploadedAttachment } from './attachments.service';

const UPLOADERS = ['tasks.create', 'tasks.update', 'tasks.comment', 'expenses.create', 'expenses.update', 'assets.manage'] as const;

@ApiTags('Attachments')
@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post()
  @RequireAnyPermission(...UPLOADERS)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: ATTACHMENT_MAX_BYTES, files: 1, fields: 0 }, defParamCharset: 'utf8' } as never))
  @ApiOperation({
    summary: `Attach an image or PDF (up to ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB) to a ticket (taskId), an expense (expenseId) or an asset (assetId); without one it waits to be linked when the item is created (attachmentIds)`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiZodQuery(attachmentUploadQuerySchema)
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } })
  upload(@ZQuery(attachmentUploadQuerySchema) q: AttachmentUploadQuery, @UploadedFile() file?: UploadedAttachment) {
    return this.attachments.upload(file, q);
  }

  @Get(':id')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned', 'expenses.view', 'assets.view')
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  @ApiOperation({ summary: 'The file, for anyone who can see its ticket, expense or asset' })
  @ApiProduces(...ATTACHMENT_TYPES)
  async get(@IdParam() id: string): Promise<StreamableFile> {
    const file = await this.attachments.file(id);
    return new StreamableFile(file.data, {
      type: file.contentType,
      length: file.size,
      disposition: `inline; filename="${file.fileName.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequireAnyPermission(...UPLOADERS)
  @ApiOperation({ summary: 'Remove a file (its uploader, or someone who can edit the ticket, expense or asset)' })
  async remove(@IdParam() id: string) {
    await this.attachments.remove(id);
  }
}
