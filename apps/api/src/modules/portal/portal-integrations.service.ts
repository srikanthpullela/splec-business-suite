import { Injectable } from '@nestjs/common';
import type { ClientQuotationDetailDto, ClientQuotationSummaryDto, PortalPayLinkDto, PortalQuoteDecision } from '@splec/shared';
import { PayLinksService } from '../gateways/pay-links.service';
import { PdfService, type PdfFile } from '../quotes/pdf/pdf.service';
import { QuotationsService } from '../quotes/quotations.service';

export interface RespondToQuotation {
  tenantId: string;
  clientId: string;
  quotationId: string;
  decision: PortalQuoteDecision;
  actorName: string;
  actorMembershipId: string;
  reason?: string | null;
}

/**
 * Bridge to features owned by other modules: quotations (QuotesModule), payment links (GatewaysModule)
 * and document PDFs. Callers must have authorised the client first — these services trust their inputs.
 */
@Injectable()
export class PortalIntegrations {
  constructor(
    private readonly quotations: QuotationsService,
    private readonly payLinks: PayLinksService,
    private readonly pdfs: PdfService,
  ) {}

  get quotesAvailable(): boolean {
    return true;
  }

  get payLinksAvailable(): boolean {
    return true;
  }

  listQuotations(tenantId: string, clientId: string): Promise<ClientQuotationSummaryDto[]> {
    return this.quotations.listForClient(tenantId, clientId);
  }

  getQuotation(tenantId: string, clientId: string, quotationId: string): Promise<ClientQuotationDetailDto> {
    return this.quotations.getForClient(tenantId, clientId, quotationId);
  }

  respondToQuotation(input: RespondToQuotation): Promise<ClientQuotationDetailDto> {
    return this.quotations.respondAsClient(input);
  }

  async invoicePayLink(tenantId: string, invoiceId: string): Promise<PortalPayLinkDto> {
    const { url, expiresAt } = await this.payLinks.getOrCreateInvoicePayLink(tenantId, invoiceId);
    return { url, expiresAt };
  }

  invoicePdf(tenantId: string, invoiceId: string): Promise<PdfFile> {
    return this.pdfs.invoice(tenantId, invoiceId);
  }

  quotationPdf(tenantId: string, quotationId: string): Promise<PdfFile> {
    return this.pdfs.quotation(tenantId, quotationId);
  }
}
