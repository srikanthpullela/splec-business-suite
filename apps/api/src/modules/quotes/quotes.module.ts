import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { FinanceModule } from '../finance/finance.module';
import { InvoiceDocumentsController } from './invoice-documents.controller';
import { InvoiceDocumentsService } from './invoice-documents.service';
import { PdfService } from './pdf/pdf.service';
import { PublicQuotesController } from './public-quotes.controller';
import { QuotationsController } from './quotations.controller';
import { QuotationsService } from './quotations.service';
import { QuoteShareLinks } from './quote-links';

/**
 * Quotations & proposals (versions, public approval links, conversion to invoices/projects) plus
 * server-side PDFs and emailing of invoices and quotations. `QuotationsService` exposes client-portal
 * helpers (listForClient / getForClient / respondAsClient) and `PdfService` renders documents for any module.
 */
@Module({
  imports: [FinanceModule, DeliveryModule],
  controllers: [QuotationsController, PublicQuotesController, InvoiceDocumentsController],
  providers: [QuotationsService, QuoteShareLinks, PdfService, InvoiceDocumentsService],
  exports: [QuotationsService, PdfService],
})
export class QuotesModule {}
