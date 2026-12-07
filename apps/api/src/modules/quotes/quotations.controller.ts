import { Controller, Delete, Get, Header, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  convertQuotationSchema,
  createQuotationSchema,
  markQuotationSchema,
  quotationListQuerySchema,
  sendQuotationSchema,
  updateQuotationSchema,
  type ConvertQuotationInput,
  type CreateQuotationInput,
  type MarkQuotationInput,
  type QuotationListQuery,
  type SendQuotationInput,
  type UpdateQuotationInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { pdfResponse } from './pdf-response';
import { QuotationsService } from './quotations.service';

@ApiTags('Sales · Quotations')
@Controller('quotations')
export class QuotationsController {
  constructor(private readonly quotations: QuotationsService) {}

  @Get()
  @RequirePermissions('quotations.view')
  @ApiZodQuery(quotationListQuerySchema)
  list(@ZQuery(quotationListQuerySchema) q: QuotationListQuery) {
    return this.quotations.list(q);
  }

  @Get('stats')
  @RequirePermissions('quotations.view')
  stats() {
    return this.quotations.stats();
  }

  @Get('next-number')
  @RequirePermissions('quotations.create')
  @ApiOperation({ summary: 'Preview of the next quotation number and the seller details used to derive GST' })
  nextNumber() {
    return this.quotations.nextNumber();
  }

  @Post()
  @RequirePermissions('quotations.create')
  @ApiZodBody(createQuotationSchema)
  create(@ZBody(createQuotationSchema) body: CreateQuotationInput) {
    return this.quotations.create(body);
  }

  @Get(':id')
  @RequirePermissions('quotations.view')
  get(@IdParam() id: string) {
    return this.quotations.get(id);
  }

  @Patch(':id')
  @RequirePermissions('quotations.update')
  @ApiZodBody(updateQuotationSchema)
  update(@IdParam() id: string, @ZBody(updateQuotationSchema) body: UpdateQuotationInput) {
    return this.quotations.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('quotations.delete')
  remove(@IdParam() id: string) {
    return this.quotations.remove(id);
  }

  @Get(':id/pdf')
  @RequirePermissions('quotations.view')
  @ApiProduces('application/pdf')
  @Header('Cache-Control', 'private, no-store')
  async pdf(@IdParam() id: string) {
    return pdfResponse(await this.quotations.pdf(id));
  }

  @Post(':id/send')
  @HttpCode(200)
  @RequirePermissions('quotations.send')
  @ApiOperation({
    summary:
      'Mark as sent, create (or reuse) the public approval link and email the client with the PDF attached',
  })
  @ApiZodBody(sendQuotationSchema)
  send(@IdParam() id: string, @ZBody(sendQuotationSchema) body: SendQuotationInput) {
    return this.quotations.send(id, body);
  }

  @Post(':id/share-link')
  @HttpCode(200)
  @RequirePermissions('quotations.send')
  @ApiOperation({ summary: 'Create a fresh public link (the previous link stops working)' })
  createShareLink(@IdParam() id: string) {
    return this.quotations.createShareLink(id);
  }

  @Delete(':id/share-link')
  @HttpCode(204)
  @RequirePermissions('quotations.send')
  revokeShareLink(@IdParam() id: string) {
    return this.quotations.revokeShareLink(id);
  }

  @Post(':id/mark')
  @HttpCode(200)
  @RequirePermissions('quotations.send')
  @ApiOperation({ summary: 'Record a decision the client made offline' })
  @ApiZodBody(markQuotationSchema)
  mark(@IdParam() id: string, @ZBody(markQuotationSchema) body: MarkQuotationInput) {
    return this.quotations.mark(id, body);
  }

  @Post(':id/revise')
  @RequirePermissions('quotations.create')
  @ApiOperation({ summary: 'Create the next version as a draft (the original keeps its status)' })
  revise(@IdParam() id: string) {
    return this.quotations.revise(id);
  }

  @Post(':id/convert-to-invoice')
  @HttpCode(200)
  @RequirePermissions('quotations.send', 'invoices.create')
  @ApiOperation({ summary: 'Create a draft invoice with identical lines and tax treatment (idempotent)' })
  @ApiZodBody(convertQuotationSchema)
  convertToInvoice(@IdParam() id: string, @ZBody(convertQuotationSchema) body: ConvertQuotationInput) {
    return this.quotations.convertToInvoice(id, body);
  }

  @Post(':id/convert-to-project')
  @HttpCode(200)
  @RequirePermissions('quotations.send', 'projects.create')
  @ApiOperation({ summary: 'Create a fixed-price project for the client from this quotation (idempotent)' })
  @ApiZodBody(convertQuotationSchema)
  convertToProject(@IdParam() id: string, @ZBody(convertQuotationSchema) body: ConvertQuotationInput) {
    return this.quotations.convertToProject(id, body);
  }
}
