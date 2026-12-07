import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { DocumentEmailStatus, EmailDocumentInput, EmailDocumentResultDto } from '@splec/shared';
import { dateOnly, money } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { MailService } from '../../core/mail/mail.service';
import { PdfService, type PdfFile } from './pdf/pdf.service';
import { formatDocDate, formatMoney, oneLine } from './pdf/pdf-format';

/** Invoice PDFs and emailing issued invoices (with the PDF attached) to the client. */
@Injectable()
export class InvoiceDocumentsService {
  private readonly logger = new Logger('InvoiceDocuments');

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly pdfs: PdfService,
  ) {}

  pdf(id: string): Promise<PdfFile> {
    const auth = requireAuth();
    return this.pdfs.invoice(auth.tenantId!, id);
  }

  async email(id: string, input: EmailDocumentInput): Promise<EmailDocumentResultDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const info = await this.db.tenant(async (tx) => {
      const inv = assertFound(
        await tx.invoice.findFirst({ where: { id, tenantId }, include: { client: true } }),
        'Invoice',
      );
      if (inv.status === 'DRAFT')
        throw conflict('Issue the invoice before emailing it', 'INVOICE_NOT_ISSUED');
      const primary = await tx.clientContact.findFirst({
        where: { tenantId, clientId: inv.clientId, isPrimary: true },
        orderBy: { createdAt: 'asc' },
      });
      const recipient = input.to ?? primary?.email ?? inv.client.email ?? null;
      if (!recipient) {
        throw new BadRequestException({
          message: 'This client has no email address on file — enter a recipient',
          code: 'NO_RECIPIENT',
          details: [{ path: 'to', message: 'Enter a recipient email' }],
        });
      }
      const profile = assertFound(
        await tx.companyProfile.findUnique({ where: { tenantId } }),
        'Company profile',
      );
      return {
        recipient,
        greeting:
          primary?.email && recipient.toLowerCase() === primary.email.toLowerCase()
            ? primary.name
            : inv.client.name,
        number: inv.number,
        status: inv.status,
        total: money(inv.total)!,
        balanceDue: money(inv.balanceDue)!,
        dueDate: dateOnly(inv.dueDate)!,
        currency: inv.currency,
        company: profile.displayName,
        replyTo: profile.email,
      };
    });

    let emailStatus: DocumentEmailStatus;
    try {
      const pdf = await this.pdfs.invoice(tenantId, id);
      const open = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'].includes(info.status);
      const summary = [
        `Invoice: ${info.number}`,
        `Amount: ${formatMoney(info.total, info.currency)}`,
        open ? `Balance due: ${formatMoney(info.balanceDue, info.currency)}` : null,
        open ? `Due date: ${formatDocDate(info.dueDate)}` : null,
        info.status === 'PAID' ? 'Status: Paid in full — thank you.' : null,
        info.status === 'CANCELLED' ? 'Status: Cancelled — this invoice is not payable.' : null,
      ]
        .filter(Boolean)
        .join('\n');
      await this.mail.send({
        to: info.recipient,
        subject: oneLine(`Invoice ${info.number} from ${info.company}`),
        text: [
          `Hi ${info.greeting},`,
          input.message?.trim() || `Please find invoice ${info.number} attached.`,
          summary,
          `Regards,\n${info.company}`,
        ].join('\n\n'),
        attachments: [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }],
        replyTo: info.replyTo ?? undefined,
      });
      emailStatus = this.mail.enabled ? 'SENT' : 'NOT_CONFIGURED';
    } catch (err) {
      this.logger.error(`Emailing invoice ${info.number} failed: ${(err as Error).message}`);
      emailStatus = 'FAILED';
    }

    if (emailStatus === 'SENT') {
      await this.db.tenant((tx) =>
        this.audit.record(tx, {
          action: 'invoice.emailed',
          entityType: 'invoice',
          entityId: id,
          summary: `Emailed invoice ${info.number} to ${info.recipient}`,
        }),
      );
    }
    return { emailSent: emailStatus === 'SENT', emailStatus, recipient: info.recipient };
  }
}
