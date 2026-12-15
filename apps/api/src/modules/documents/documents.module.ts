import { Module } from '@nestjs/common';
import { DocumentFoldersController, DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

/** Documents: the company's files (with versions) and links, in folders. */
@Module({
  controllers: [DocumentFoldersController, DocumentsController],
  providers: [DocumentsService],
})
export class DocumentsModule {}
