import { Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { emailDocumentSchema, type EmailDocumentInput } from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, IdParam, ZBody } from '../../core/validation/zod';
import { InvoiceDocumentsService } from './invoice-documents.service';
import { pdfResponse } from './pdf-response';

@ApiTags('Finance · Invoices')
@Controller('invoices')
export class InvoiceDocumentsController {
  constructor(private readonly documents: InvoiceDocumentsService) {}

  @Get(':id/pdf')
  @RequirePermissions('invoices.view')
  @ApiProduces('application/pdf')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Download the invoice as a PDF' })
  async pdf(@IdParam() id: string) {
    return pdfResponse(await this.documents.pdf(id));
  }

  @Post(':id/email')
  @HttpCode(200)
  @RequirePermissions('invoices.issue')
  @ApiOperation({ summary: 'Email the issued invoice (PDF attached) to the client' })
  @ApiZodBody(emailDocumentSchema)
  email(@IdParam() id: string, @ZBody(emailDocumentSchema) body: EmailDocumentInput) {
    return this.documents.email(id, body);
  }
}
