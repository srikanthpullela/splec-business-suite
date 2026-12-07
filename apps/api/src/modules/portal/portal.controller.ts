import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  createSupportRequestSchema,
  portalActivityQuerySchema,
  portalCommentSchema,
  portalInvoiceListQuerySchema,
  portalPageQuerySchema,
  portalQuoteResponseSchema,
  portalSupportListQuerySchema,
  type CreateSupportRequest,
  type PortalActivityQuery,
  type PortalCommentInput,
  type PortalInvoiceListQuery,
  type PortalPageQuery,
  type PortalQuoteResponse,
  type PortalSupportListQuery,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { pdfResponse } from '../quotes/pdf-response';
import { PortalService } from './portal.service';

/** Writes by external client users are rate-limited per user/IP on top of the global limit. */
const WRITE_LIMIT = { default: { limit: 30, ttl: 60_000 } };

/**
 * Client portal API for external customers (`portal.access`). Everything is scoped to the caller's
 * client; requests for anything else return 404.
 */
@ApiTags('Client portal')
@Controller('portal')
@RequirePermissions('portal.access')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get('me')
  @ApiOperation({ summary: 'Client, company branding, signed-in user and headline counts' })
  me() {
    return this.portal.me();
  }

  @Get('activity')
  @ApiZodQuery(portalActivityQuerySchema)
  activity(@ZQuery(portalActivityQuerySchema) q: PortalActivityQuery) {
    return this.portal.activity(q);
  }

  @Get('projects')
  projects() {
    return this.portal.listProjects();
  }

  @Get('projects/:id')
  project(@IdParam() id: string) {
    return this.portal.getProject(id);
  }

  @Get('tasks/:id')
  task(@IdParam() id: string) {
    return this.portal.getTask(id);
  }

  @Post('tasks/:id/comments')
  @Throttle(WRITE_LIMIT)
  @ApiOperation({ summary: 'Add a message to the client-visible discussion of a shared task' })
  @ApiZodBody(portalCommentSchema)
  comment(@IdParam() id: string, @ZBody(portalCommentSchema) body: PortalCommentInput) {
    return this.portal.addComment(id, body.body);
  }

  @Get('support')
  @ApiZodQuery(portalSupportListQuerySchema)
  support(@ZQuery(portalSupportListQuerySchema) q: PortalSupportListQuery) {
    return this.portal.listSupport(q);
  }

  @Post('support')
  @Throttle(WRITE_LIMIT)
  @ApiOperation({ summary: 'Raise a support request (creates a SUPPORT task in one of your projects)' })
  @ApiZodBody(createSupportRequestSchema)
  createSupport(@ZBody(createSupportRequestSchema) body: CreateSupportRequest) {
    return this.portal.createSupport(body);
  }

  @Get('invoices')
  @ApiZodQuery(portalInvoiceListQuerySchema)
  invoices(@ZQuery(portalInvoiceListQuerySchema) q: PortalInvoiceListQuery) {
    return this.portal.listInvoices(q);
  }

  @Get('invoices/:id')
  invoice(@IdParam() id: string) {
    return this.portal.getInvoice(id);
  }

  @Get('invoices/:id/pdf')
  @Throttle(WRITE_LIMIT)
  @ApiOperation({ summary: 'Download the invoice as a PDF' })
  async invoicePdf(@IdParam() id: string) {
    return pdfResponse(await this.portal.invoicePdf(id));
  }

  @Post('invoices/:id/pay-link')
  @HttpCode(200)
  @Throttle(WRITE_LIMIT)
  @ApiOperation({ summary: 'Online payment link for an invoice with a balance due' })
  payLink(@IdParam() id: string) {
    return this.portal.payLink(id);
  }

  @Get('payments')
  @ApiZodQuery(portalPageQuerySchema)
  payments(@ZQuery(portalPageQuerySchema) q: PortalPageQuery) {
    return this.portal.listPayments(q);
  }

  @Get('quotations')
  quotations() {
    return this.portal.listQuotations();
  }

  @Get('quotations/:id')
  quotation(@IdParam() id: string) {
    return this.portal.getQuotation(id);
  }

  @Get('quotations/:id/pdf')
  @Throttle(WRITE_LIMIT)
  @ApiOperation({ summary: 'Download the quotation as a PDF' })
  async quotationPdf(@IdParam() id: string) {
    return pdfResponse(await this.portal.quotationPdf(id));
  }

  @Post('quotations/:id/respond')
  @HttpCode(200)
  @Throttle(WRITE_LIMIT)
  @ApiOperation({ summary: 'Accept (with a typed name) or decline (with a reason) a quotation' })
  @ApiZodBody(portalQuoteResponseSchema)
  respond(@IdParam() id: string, @ZBody(portalQuoteResponseSchema) body: PortalQuoteResponse) {
    return this.portal.respondToQuotation(id, body);
  }
}
