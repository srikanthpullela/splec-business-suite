import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma, type CompanyProfile, type ShareLink } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  CLIENT_VISIBLE_QUOTATION_STATUSES,
  DEFAULT_QUOTATION_VALIDITY_DAYS,
  QUOTATION_SORT_FIELDS,
  QUOTATION_STATUSES,
  addDaysIso,
  createProjectSchema,
  deriveTaxMode,
  fiscalYearLabel,
  formatInvoiceNumber,
  quotationBaseNumber,
  quotationVersionNumber,
  type ClientQuotationDetailDto,
  type ClientQuotationSummaryDto,
  type ConvertQuotationInput,
  type CreateQuotationInput,
  type DocumentEmailStatus,
  type MarkQuotationInput,
  type NextQuotationNumberDto,
  type Paginated,
  type PublicQuotationDto,
  type QuotationDecision,
  type QuotationDetailDto,
  type QuotationInvoiceConversionDto,
  type QuotationListDto,
  type QuotationListQuery,
  type QuotationProjectConversionDto,
  type QuotationShareLinkDto,
  type QuotationShareLinkResultDto,
  type QuotationStatsDto,
  type QuotationStatus,
  type RespondQuotationInput,
  type SendQuotationInput,
  type SendQuotationResultDto,
  type TaxMode,
  type UpdateQuotationInput,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { can, requireAuth } from '../../core/auth/auth.decorators';
import { currentAuth } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { MailService } from '../../core/mail/mail.service';
import { ProjectsService } from '../delivery/projects.service';
import { buyerParty, dbDate, sellerParty, todayIso } from '../finance/finance.utils';
import { InvoicesService } from '../finance/invoices.service';
import { PdfService, type PdfFile } from './pdf/pdf.service';
import { formatDocDate, formatMoney, oneLine } from './pdf/pdf-format';
import { QuoteShareLinks } from './quote-links';
import { notifyQuotationDecision } from './quote-notifications';
import {
  nextVersionSelect,
  notSupersededWhere,
  quotationListInclude,
  toBrandingDto,
  toPublicDocument,
  toQuotationDocumentDto,
  toQuotationListDto,
} from './quotes.mappers';
import {
  daysBetween,
  effectiveQuotationStatus,
  isSupersededBy,
  nextVersionNumber,
  quotationItemRows,
  quotationNumberFor,
  shareLinkExpiry,
  toLineInput,
} from './quotes.utils';

const badRequest = (message: string, code = 'VALIDATION_ERROR', path?: string) =>
  new BadRequestException({ message, code, ...(path ? { details: [{ path, message }] } : {}) });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

const json = (v: unknown) => v as Prisma.InputJsonObject;
const pick = <T>(value: T | undefined, fallback: T): T => (value !== undefined ? value : fallback);

const detailInclude = {
  client: { include: { contacts: { where: { isPrimary: true }, orderBy: { createdAt: 'asc' }, take: 1 } } },
  project: { select: { id: true, code: true, name: true } },
  items: { orderBy: { position: 'asc' } },
  nextVersion: nextVersionSelect,
  convertedInvoice: { select: { id: true, number: true, status: true, total: true } },
} satisfies Prisma.QuotationInclude;

const actionInclude = {
  client: true,
  items: { orderBy: { position: 'asc' } },
  nextVersion: nextVersionSelect,
} satisfies Prisma.QuotationInclude;

type ActionRow = Prisma.QuotationGetPayload<{ include: typeof actionInclude }>;

type DecisionVia = 'link' | 'portal' | 'staff';

const CLOSED_VERB: Partial<Record<QuotationStatus, string>> = {
  ACCEPTED: 'accepted',
  REJECTED: 'declined',
  CONVERTED: 'converted',
  EXPIRED: 'expired',
};

/**
 * Quotations & proposals: GST-ready drafts with fiscal-year numbering, sending with a public approval
 * link, client accept/decline (share link, client portal or recorded by staff), revisions, and
 * conversion into a draft invoice or a project without re-entering anything.
 */
@Injectable()
export class QuotationsService {
  private readonly logger = new Logger('Quotations');

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly mail: MailService,
    private readonly links: QuoteShareLinks,
    private readonly pdfs: PdfService,
    private readonly invoices: InvoicesService,
    private readonly projects: ProjectsService,
  ) {}

  // ─────────────────────────── Queries ───────────────────────────

  list(q: QuotationListQuery): Promise<Paginated<QuotationListDto>> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      await this.expireDue(tx, tenantId, today);
      const where = this.listWhere(tenantId, q);
      const [rows, total] = await Promise.all([
        tx.quotation.findMany({
          where,
          include: quotationListInclude,
          orderBy: [orderBy(q.sort, QUOTATION_SORT_FIELDS, { issueDate: 'desc' }), { createdAt: 'desc' }],
          ...pageArgs(q),
        }),
        tx.quotation.count({ where }),
      ]);
      return paginated(
        rows.map((r) => toQuotationListDto(r, today)),
        total,
        q,
      );
    });
  }

  private listWhere(tenantId: string, q: QuotationListQuery): Prisma.QuotationWhereInput {
    const and: Prisma.QuotationWhereInput[] = [{ tenantId, deletedAt: null }, notSupersededWhere];
    if (q.q) {
      and.push({
        OR: [
          { number: { contains: q.q, mode: 'insensitive' } },
          { title: { contains: q.q, mode: 'insensitive' } },
          { client: { name: { contains: q.q, mode: 'insensitive' } } },
        ],
      });
    }
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.clientId) and.push({ clientId: q.clientId });
    if (q.leadId) and.push({ leadId: q.leadId });
    if (q.projectId) and.push({ projectId: q.projectId });
    if (q.from) and.push({ issueDate: { gte: dbDate(q.from) } });
    if (q.to) and.push({ issueDate: { lte: dbDate(q.to) } });
    return { AND: and };
  }

  stats(): Promise<QuotationStatsDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      await this.expireDue(tx, tenantId, today);
      const current: Prisma.QuotationWhereInput = {
        AND: [{ tenantId, deletedAt: null }, notSupersededWhere],
      };
      const groups = await tx.quotation.groupBy({
        by: ['status'],
        where: current,
        _count: { _all: true },
        _sum: { total: true },
      });
      const byStatus = Object.fromEntries(
        QUOTATION_STATUSES.map((s) => [s, { count: 0, total: '0.00' }]),
      ) as QuotationStatsDto['byStatus'];
      for (const g of groups) byStatus[g.status] = { count: g._count._all, total: money(g._sum.total ?? 0)! };
      const won = byStatus.ACCEPTED.count + byStatus.CONVERTED.count;
      const decided = won + byStatus.REJECTED.count + byStatus.EXPIRED.count;
      const expiring = await tx.quotation.aggregate({
        where: {
          AND: [
            current,
            { status: 'SENT', validUntil: { gte: dbDate(today), lte: dbDate(addDaysIso(today, 7)) } },
          ],
        },
        _count: { _all: true },
        _sum: { total: true },
      });
      return {
        currency: profile.currency,
        byStatus,
        openValue: byStatus.SENT.total,
        openCount: byStatus.SENT.count,
        acceptanceRate: decided ? Math.round((won / decided) * 10_000) / 10_000 : null,
        decidedCount: decided,
        expiringThisWeek: expiring._count._all,
        expiringThisWeekValue: money(expiring._sum.total ?? 0)!,
      };
    });
  }

  nextNumber(): Promise<NextQuotationNumberDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const p = await this.profile(tx, auth.tenantId!);
      const fy = fiscalYearLabel(todayIso(p.timezone), p.fiscalYearStartMonth);
      return {
        number: formatInvoiceNumber(p.quotePrefix, fy, p.quoteNextNumber),
        fiscalYear: fy,
        sellerStateCode: p.stateCode,
        currency: p.currency,
        gstin: p.gstin,
        defaultValidityDays: DEFAULT_QUOTATION_VALIDITY_DAYS,
      };
    });
  }

  get(id: string): Promise<QuotationDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      await this.expireDue(tx, tenantId, today, id);
      return this.detail(tx, tenantId, id, profile, today);
    });
  }

  // ─────────────────────────── Drafts ───────────────────────────

  create(input: CreateQuotationInput): Promise<QuotationDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await this.profile(tx, tenantId);
      const client = await this.loadClient(tx, tenantId, input.clientId);
      await this.checkLead(tx, tenantId, input.leadId);
      await this.checkProject(tx, tenantId, input.projectId, client.id);
      const today = todayIso(profile.timezone);
      const issueDate = input.issueDate ?? today;
      const validUntil = input.validUntil ?? addDaysIso(issueDate, DEFAULT_QUOTATION_VALIDITY_DAYS);
      if (validUntil < issueDate)
        throw badRequest(
          'Valid-until date cannot be before the issue date',
          'VALIDATION_ERROR',
          'validUntil',
        );
      const pos = input.placeOfSupplyStateCode ?? client.stateCode ?? null;
      const taxMode: TaxMode =
        input.taxMode ??
        deriveTaxMode({
          sellerStateCode: profile.stateCode,
          placeOfSupplyStateCode: pos,
          clientCountry: client.country,
        });

      // Atomic sequence: the row lock taken by this UPDATE serialises concurrent creates for the tenant.
      const numbering = await tx.companyProfile.update({
        where: { tenantId },
        data: { quoteNextNumber: { increment: 1 } },
      });
      const number = quotationNumberFor(
        numbering.quotePrefix,
        issueDate,
        numbering.fiscalYearStartMonth,
        numbering.quoteNextNumber - 1,
      );
      if (await tx.quotation.findFirst({ where: { tenantId, number }, select: { id: true } })) {
        throw conflict(
          `Quotation number ${number} already exists — adjust the quotation prefix in company settings`,
          'QUOTATION_NUMBER_TAKEN',
        );
      }

      const id = randomUUID();
      const { rows, totals } = quotationItemRows(tenantId, id, input.items, taxMode);
      await tx.quotation.create({
        data: {
          id,
          tenantId,
          number,
          title: input.title,
          clientId: client.id,
          leadId: input.leadId ?? null,
          projectId: input.projectId ?? null,
          status: 'DRAFT',
          version: 1,
          issueDate: dbDate(issueDate),
          validUntil: dbDate(validUntil),
          currency: client.currency || profile.currency,
          taxMode,
          placeOfSupplyStateCode: pos,
          paymentTerms: input.paymentTerms ?? null,
          deliveryTimeline: input.deliveryTimeline ?? null,
          introduction: input.introduction ?? null,
          notes: input.notes ?? null,
          terms: input.terms ?? null,
          createdById: auth.membershipId,
          ...totals,
        },
      });
      if (rows.length) await tx.quotationItem.createMany({ data: rows });
      await this.audit.record(tx, {
        action: 'quotation.created',
        entityType: 'quotation',
        entityId: id,
        summary: `Created quotation ${number} for ${client.name} (${money(totals.total)} ${client.currency || profile.currency})`,
      });
      await this.events.publish(tx, 'quotation.created', {
        quotationId: id,
        number,
        title: input.title,
        clientId: client.id,
        leadId: input.leadId ?? null,
        total: money(totals.total)!,
        currency: client.currency || profile.currency,
        version: 1,
      });
      return this.detail(tx, tenantId, id, profile, today);
    });
  }

  update(id: string, input: UpdateQuotationInput): Promise<QuotationDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.lock(tx, tenantId, id);
      const existing = assertFound(
        await tx.quotation.findFirst({
          where: { id, tenantId, deletedAt: null },
          include: { items: { orderBy: { position: 'asc' } } },
        }),
        'Quotation',
      );
      if (existing.status !== 'DRAFT')
        throw conflict(
          'Only draft quotations can be edited — revise it to create a new version',
          'QUOTATION_NOT_DRAFT',
        );
      const profile = await this.profile(tx, tenantId);
      const clientId = input.clientId ?? existing.clientId;
      const client = await this.loadClient(tx, tenantId, clientId);
      const clientChanged = clientId !== existing.clientId;
      if (input.leadId) await this.checkLead(tx, tenantId, input.leadId);
      let projectId = pick(input.projectId, existing.projectId);
      if (input.projectId === undefined && clientChanged && projectId) {
        // Keep the linked project only if it also belongs to the new client.
        const p = await tx.project.findFirst({
          where: { id: projectId, tenantId, deletedAt: null },
          select: { clientId: true },
        });
        if (!p || (p.clientId && p.clientId !== clientId)) projectId = null;
      }
      await this.checkProject(tx, tenantId, projectId, client.id);
      const issueDate = input.issueDate ?? dateOnly(existing.issueDate)!;
      const validUntil = input.validUntil ?? dateOnly(existing.validUntil)!;
      if (validUntil < issueDate)
        throw badRequest(
          'Valid-until date cannot be before the issue date',
          'VALIDATION_ERROR',
          'validUntil',
        );
      const pos =
        input.placeOfSupplyStateCode !== undefined
          ? (input.placeOfSupplyStateCode ?? client.stateCode ?? null)
          : clientChanged
            ? (client.stateCode ?? null)
            : existing.placeOfSupplyStateCode;
      // undefined → keep the current mode (re-derive if the client/place of supply changed); null → re-derive; value → explicit.
      const taxMode: TaxMode =
        input.taxMode ??
        (input.taxMode === undefined && !clientChanged && input.placeOfSupplyStateCode === undefined
          ? existing.taxMode
          : deriveTaxMode({
              sellerStateCode: profile.stateCode,
              placeOfSupplyStateCode: pos,
              clientCountry: client.country,
            }));
      const items = input.items ?? existing.items.map(toLineInput);
      const { rows, totals } = quotationItemRows(tenantId, id, items, taxMode);
      await tx.quotationItem.deleteMany({ where: { quotationId: id, tenantId } });
      if (rows.length) await tx.quotationItem.createMany({ data: rows });
      const data = {
        title: input.title ?? existing.title,
        clientId,
        leadId: pick(input.leadId, existing.leadId) ?? null,
        projectId: projectId ?? null,
        issueDate: dbDate(issueDate),
        validUntil: dbDate(validUntil),
        taxMode,
        placeOfSupplyStateCode: pos,
        paymentTerms: pick(input.paymentTerms, existing.paymentTerms) ?? null,
        deliveryTimeline: pick(input.deliveryTimeline, existing.deliveryTimeline) ?? null,
        introduction: pick(input.introduction, existing.introduction) ?? null,
        notes: pick(input.notes, existing.notes) ?? null,
        terms: pick(input.terms, existing.terms) ?? null,
        currency: clientChanged ? client.currency || profile.currency : existing.currency,
        ...totals,
      };
      await tx.quotation.update({ where: { id }, data });
      const { items: _items, ...before } = existing;
      await this.audit.record(tx, {
        action: 'quotation.updated',
        entityType: 'quotation',
        entityId: id,
        summary: `Updated draft quotation ${existing.number} (${money(totals.total)} ${data.currency})`,
        changes: AuditService.diff(
          before as unknown as Record<string, unknown>,
          data,
        ) as Prisma.InputJsonValue,
      });
      const today = todayIso(profile.timezone);
      return this.detail(tx, tenantId, id, profile, today);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.lock(tx, tenantId, id);
      const q = assertFound(
        await tx.quotation.findFirst({ where: { id, tenantId, deletedAt: null } }),
        'Quotation',
      );
      if (q.status !== 'DRAFT') throw conflict('Only draft quotations can be deleted', 'QUOTATION_NOT_DRAFT');
      // Detach from the revision chain so the previous version can be revised again.
      await tx.quotation.update({ where: { id }, data: { deletedAt: new Date(), previousVersionId: null } });
      await this.links.revokeAll(tx, tenantId, id);
      await this.audit.record(tx, {
        action: 'quotation.deleted',
        entityType: 'quotation',
        entityId: id,
        summary: `Deleted draft quotation ${q.number} · ${q.title}`,
      });
    });
  }

  // ─────────────────────────── Sending & sharing ───────────────────────────

  async send(id: string, input: SendQuotationInput): Promise<SendQuotationResultDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const prepared = await this.db.tenant(async (tx) => {
      const q = await this.loadForAction(tx, tenantId, id, true);
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      const status = effectiveQuotationStatus(q.status, dateOnly(q.validUntil)!, today);
      if (isSupersededBy(q.nextVersion))
        throw conflict('A newer version of this quotation has already been sent', 'QUOTATION_SUPERSEDED');
      if (status === 'EXPIRED')
        throw conflict(
          'This quotation has expired — revise it to send an updated version',
          'QUOTATION_EXPIRED',
        );
      if (status !== 'DRAFT' && status !== 'SENT')
        throw conflict(
          `This quotation has already been ${CLOSED_VERB[status] ?? status.toLowerCase()}`,
          'QUOTATION_CLOSED',
        );
      if (!q.items.length) throw badRequest('Add at least one line item before sending', 'QUOTATION_EMPTY');
      if (!q.total.greaterThan(0))
        throw badRequest('Quotation total must be greater than zero', 'QUOTATION_ZERO_TOTAL');
      if (dateOnly(q.validUntil)! < today)
        throw badRequest(
          'The valid-until date is in the past — update it before sending',
          'QUOTATION_VALIDITY_PAST',
          'validUntil',
        );
      if (q.client.deletedAt) throw badRequest('Client has been deleted', 'INVALID_CLIENT');

      const firstSend = q.status === 'DRAFT';
      if (firstSend) {
        const updated = await tx.quotation.updateMany({
          where: { id, tenantId, status: 'DRAFT' },
          data: {
            status: 'SENT',
            sentAt: new Date(),
            sellerSnapshot: json(sellerParty(profile)),
            buyerSnapshot: json(buyerParty(q.client)),
          },
        });
        if (updated.count !== 1)
          throw conflict('Quotation was modified concurrently, please retry', 'CONCURRENT_UPDATE');
      }

      // Re-sending keeps the client's existing link working; a fresh one is created only when needed.
      const active = await this.links.active(tx, tenantId, id);
      let shareUrl = active ? this.links.urlOf(active) : null;
      if (!shareUrl) {
        await this.links.revokeAll(tx, tenantId, id);
        const created = await this.links.create(tx, {
          tenantId,
          quotationId: id,
          expiresAt: shareLinkExpiry(dateOnly(q.validUntil)!, profile.timezone),
          createdById: auth.membershipId,
        });
        shareUrl = created.url;
      }

      const primary = await tx.clientContact.findFirst({
        where: { tenantId, clientId: q.clientId, isPrimary: true },
        orderBy: { createdAt: 'asc' },
      });
      const recipient = input.to ?? primary?.email ?? q.client.email ?? null;
      const greeting =
        recipient && primary?.email && recipient.toLowerCase() === primary.email.toLowerCase()
          ? primary.name
          : q.client.name;
      const emailing = !!recipient && this.mail.enabled;
      await this.audit.record(tx, {
        action: 'quotation.sent',
        entityType: 'quotation',
        entityId: id,
        summary: `${firstSend ? 'Sent' : 'Re-sent'} quotation ${q.number} to ${q.client.name}${
          emailing
            ? ` — emailed to ${recipient}`
            : recipient
              ? ' — share link only (email is not configured)'
              : ' — share link only (no recipient email)'
        }`,
        changes: firstSend ? { status: { from: 'DRAFT', to: 'SENT' } } : undefined,
      });
      await this.events.publish(tx, 'quotation.sent', {
        quotationId: id,
        number: q.number,
        clientId: q.clientId,
        total: money(q.total)!,
        currency: q.currency,
        validUntil: dateOnly(q.validUntil)!,
        resent: !firstSend,
        recipient,
      });
      return {
        shareUrl,
        recipient,
        greeting,
        detail: await this.detail(tx, tenantId, id, profile, today),
        mail: {
          number: q.number,
          title: q.title,
          total: money(q.total)!,
          currency: q.currency,
          validUntil: dateOnly(q.validUntil)!,
          company: profile.displayName,
          replyTo: profile.email,
        },
      };
    });

    let emailStatus: DocumentEmailStatus = 'NO_RECIPIENT';
    if (prepared.recipient) {
      emailStatus = await this.deliver(async () => {
        const pdf = await this.pdfs.quotation(tenantId, id);
        const m = prepared.mail;
        await this.mail.send({
          to: prepared.recipient!,
          subject: oneLine(`Quotation ${m.number} from ${m.company} — ${m.title}`),
          text: [
            `Hi ${prepared.greeting},`,
            input.message?.trim() || `Please find our quotation for “${m.title}” attached.`,
            `Quotation: ${m.number}\nTotal: ${formatMoney(m.total, m.currency)}\nValid until: ${formatDocDate(m.validUntil)}`,
            'You can review the quotation and accept or decline it online — no account needed.',
            `Regards,\n${m.company}`,
          ].join('\n\n'),
          action: { label: 'Review quotation', url: prepared.shareUrl },
          attachments: [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }],
          replyTo: m.replyTo ?? undefined,
        });
      });
    }
    return {
      shareUrl: prepared.shareUrl,
      emailSent: emailStatus === 'SENT',
      emailStatus,
      recipient: prepared.recipient,
      quotation: prepared.detail,
    };
  }

  /** Runs an email delivery after the business change committed; never fails the request. */
  private async deliver(send: () => Promise<void>): Promise<DocumentEmailStatus> {
    try {
      await send();
      return this.mail.enabled ? 'SENT' : 'NOT_CONFIGURED';
    } catch (err) {
      this.logger.error(`Document email failed: ${(err as Error).message}`);
      return 'FAILED';
    }
  }

  createShareLink(id: string): Promise<QuotationShareLinkResultDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const q = await this.loadForAction(tx, tenantId, id, true);
      if (q.status === 'DRAFT')
        throw conflict('Send the quotation before sharing a link', 'QUOTATION_NOT_SENT');
      const profile = await this.profile(tx, tenantId);
      const expiresAt = shareLinkExpiry(dateOnly(q.validUntil)!, profile.timezone);
      if (expiresAt <= new Date())
        throw conflict(
          'This quotation is past its validity — revise it to share an updated version',
          'QUOTATION_EXPIRED',
        );
      const revoked = await this.links.revokeAll(tx, tenantId, id);
      const { link, url } = await this.links.create(tx, {
        tenantId,
        quotationId: id,
        expiresAt,
        createdById: auth.membershipId,
      });
      await this.audit.record(tx, {
        action: 'quotation.link_created',
        entityType: 'quotation',
        entityId: id,
        summary: `Created a new share link for quotation ${q.number}${revoked ? ' (previous link revoked)' : ''}`,
      });
      return { shareUrl: url, shareLink: this.linkDto(link) };
    });
  }

  revokeShareLink(id: string): Promise<void> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const q = assertFound(
        await tx.quotation.findFirst({ where: { id, tenantId, deletedAt: null }, select: { number: true } }),
        'Quotation',
      );
      const revoked = await this.links.revokeAll(tx, tenantId, id);
      if (revoked)
        await this.audit.record(tx, {
          action: 'quotation.link_revoked',
          entityType: 'quotation',
          entityId: id,
          summary: `Revoked the share link for quotation ${q.number}`,
        });
    });
  }

  // ─────────────────────────── Decisions & versions ───────────────────────────

  /** Staff records a decision the client communicated offline. */
  mark(id: string, input: MarkQuotationInput): Promise<QuotationDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const q = await this.loadForAction(tx, tenantId, id, true);
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      this.assertAwaitingDecision(q, today);
      await this.applyDecision(tx, q, {
        status: input.decision,
        byName: q.client.name,
        reason: input.reason,
        via: 'staff',
        actorMembershipId: auth.membershipId,
      });
      return this.detail(tx, tenantId, id, profile, today);
    });
  }

  revise(id: string): Promise<QuotationDetailDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const src = await this.loadForAction(tx, tenantId, id, true);
      if (src.status === 'DRAFT')
        throw conflict(
          'Drafts can be edited directly — revise a quotation once it has been sent',
          'QUOTATION_IS_DRAFT',
        );
      if (src.status === 'CONVERTED')
        throw conflict(
          'Converted quotations cannot be revised — create a new quotation instead',
          'QUOTATION_CONVERTED',
        );
      if (src.nextVersion && !src.nextVersion.deletedAt) {
        throw conflict(
          `A newer version (${src.nextVersion.number}) already exists — revise that one instead`,
          'QUOTATION_HAS_NEWER_VERSION',
        );
      }
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      const base = quotationBaseNumber(src.number);
      const chain = await tx.quotation.findMany({
        where: { tenantId, OR: [{ number: base }, { number: { startsWith: `${base}-v` } }] },
        select: { version: true },
      });
      const version = nextVersionNumber(chain.map((c) => c.version));
      const number = quotationVersionNumber(base, version);
      if (await tx.quotation.findFirst({ where: { tenantId, number }, select: { id: true } }))
        throw conflict(`Quotation number ${number} already exists`, 'QUOTATION_NUMBER_TAKEN');
      const validity = Math.max(1, daysBetween(dateOnly(src.issueDate)!, dateOnly(src.validUntil)!));
      const newId = randomUUID();
      const { rows, totals } = quotationItemRows(tenantId, newId, src.items.map(toLineInput), src.taxMode);
      await tx.quotation.create({
        data: {
          id: newId,
          tenantId,
          number,
          title: src.title,
          clientId: src.clientId,
          leadId: src.leadId,
          projectId: src.projectId,
          status: 'DRAFT',
          version,
          previousVersionId: src.id,
          issueDate: dbDate(today),
          validUntil: dbDate(addDaysIso(today, validity)),
          currency: src.currency,
          taxMode: src.taxMode,
          placeOfSupplyStateCode: src.placeOfSupplyStateCode,
          paymentTerms: src.paymentTerms,
          deliveryTimeline: src.deliveryTimeline,
          introduction: src.introduction,
          notes: src.notes,
          terms: src.terms,
          createdById: auth.membershipId,
          ...totals,
        },
      });
      if (rows.length) await tx.quotationItem.createMany({ data: rows });
      await this.audit.record(tx, {
        action: 'quotation.revised',
        entityType: 'quotation',
        entityId: newId,
        summary: `Created ${number} (version ${version}) revising ${src.number}`,
        changes: { previousVersionId: src.id },
      });
      await this.events.publish(tx, 'quotation.created', {
        quotationId: newId,
        number,
        title: src.title,
        clientId: src.clientId,
        leadId: src.leadId,
        total: money(totals.total)!,
        currency: src.currency,
        version,
        previousVersionId: src.id,
      });
      return this.detail(tx, tenantId, newId, profile, today);
    });
  }

  // ─────────────────────────── Conversion ───────────────────────────

  convertToInvoice(id: string, input: ConvertQuotationInput): Promise<QuotationInvoiceConversionDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const q = await this.loadForAction(tx, tenantId, id, true);
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      if (q.convertedInvoiceId) {
        const existing = await tx.invoice.findFirst({
          where: { id: q.convertedInvoiceId, tenantId },
          select: { id: true, number: true, status: true, total: true, currency: true },
        });
        if (existing) {
          return {
            created: false,
            invoice: { ...existing, total: money(existing.total)! },
            quotation: await this.detail(tx, tenantId, id, profile, today),
          };
        }
      }
      this.assertConvertible(q, today, input.force);
      if (!q.items.length)
        throw badRequest('Add at least one line item before converting', 'QUOTATION_EMPTY');
      const project = q.projectId
        ? await tx.project.findFirst({
            where: {
              id: q.projectId,
              tenantId,
              deletedAt: null,
              OR: [{ clientId: null }, { clientId: q.clientId }],
            },
            select: { id: true },
          })
        : null;
      const invoice = await this.invoices.create({
        clientId: q.clientId,
        projectId: project?.id ?? null,
        taxMode: q.taxMode,
        placeOfSupplyStateCode: q.placeOfSupplyStateCode,
        notes: [`Ref: Quotation ${q.number} — ${q.title}`, q.notes]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, 4000),
        terms: q.paymentTerms ? `Payment terms: ${q.paymentTerms}`.slice(0, 4000) : null,
        items: q.items.map(toLineInput),
      });
      const updated = await tx.quotation.updateMany({
        where: { id, tenantId, convertedInvoiceId: null },
        data: { convertedInvoiceId: invoice.id, status: 'CONVERTED' },
      });
      if (updated.count !== 1)
        throw conflict('Quotation was modified concurrently, please retry', 'CONCURRENT_UPDATE');
      await this.audit.record(tx, {
        action: 'quotation.converted',
        entityType: 'quotation',
        entityId: id,
        summary: `Converted quotation ${q.number} into a draft invoice (${invoice.total} ${invoice.currency})`,
        changes: { status: { from: q.status, to: 'CONVERTED' }, invoiceId: invoice.id },
      });
      await this.events.publish(tx, 'quotation.converted', {
        quotationId: id,
        number: q.number,
        clientId: q.clientId,
        target: 'invoice',
        invoiceId: invoice.id,
        total: money(q.total)!,
        currency: q.currency,
        forced: q.status === 'SENT',
      });
      return {
        created: true,
        invoice: {
          id: invoice.id,
          number: invoice.number,
          status: invoice.status,
          total: invoice.total,
          currency: invoice.currency,
        },
        quotation: await this.detail(tx, tenantId, id, profile, today),
      };
    });
  }

  convertToProject(id: string, input: ConvertQuotationInput): Promise<QuotationProjectConversionDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const q = await this.loadForAction(tx, tenantId, id, true);
      const profile = await this.profile(tx, tenantId);
      const today = todayIso(profile.timezone);
      if (q.projectId) {
        const existing = await tx.project.findFirst({
          where: { id: q.projectId, tenantId, deletedAt: null },
          select: { id: true, code: true, name: true },
        });
        if (existing)
          return {
            created: false,
            project: existing,
            quotation: await this.detail(tx, tenantId, id, profile, today),
          };
      }
      this.assertConvertible(q, today, input.force);
      const parsed = createProjectSchema.safeParse({
        name: q.title,
        clientId: q.clientId,
        description: [
          `Created from quotation ${q.number}.`,
          q.deliveryTimeline ? `Delivery timeline: ${q.deliveryTimeline}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        contractValue: Number(q.taxableAmount.toString()),
        currency: q.currency,
        billingType: 'FIXED_PRICE',
        status: 'PLANNING',
      });
      if (!parsed.success)
        throw badRequest(
          parsed.error.issues[0]?.message ?? 'The quotation cannot be turned into a project',
          'VALIDATION_ERROR',
        );
      // Delivery rules apply: plan project limit, unique code, creator becomes the project manager.
      const project = await this.projects.create(parsed.data);
      await tx.quotation.update({ where: { id }, data: { projectId: project.id } });
      await this.audit.record(tx, {
        action: 'quotation.converted',
        entityType: 'quotation',
        entityId: id,
        summary: `Created project ${project.code} · ${project.name} from quotation ${q.number}`,
        changes: { projectId: project.id },
      });
      await this.events.publish(tx, 'quotation.converted', {
        quotationId: id,
        number: q.number,
        clientId: q.clientId,
        target: 'project',
        projectId: project.id,
        total: money(q.total)!,
        currency: q.currency,
        forced: q.status === 'SENT',
      });
      return {
        created: true,
        project: { id: project.id, code: project.code, name: project.name },
        quotation: await this.detail(tx, tenantId, id, profile, today),
      };
    });
  }

  // ─────────────────────────── PDF ───────────────────────────

  pdf(id: string): Promise<PdfFile> {
    const auth = requireAuth();
    return this.pdfs.quotation(auth.tenantId!, id);
  }

  // ─────────────────────────── Public share link (no auth) ───────────────────────────

  async publicView(token: string): Promise<PublicQuotationDto> {
    const link = await this.links.resolve(token);
    return this.db.tenant(
      async (tx) => {
        await this.assertClientVisible(tx, link.tenantId, link.entityId);
        const profile = await this.profile(tx, link.tenantId);
        const today = todayIso(profile.timezone);
        await this.expireDue(tx, link.tenantId, today, link.entityId);
        await tx.shareLink.update({
          where: { id: link.id },
          data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
        });
        return this.clientView(tx, link.tenantId, link.entityId, profile, today);
      },
      { tenantId: link.tenantId },
    );
  }

  async publicPdf(token: string): Promise<PdfFile> {
    const link = await this.links.resolve(token);
    await this.db.tenant((tx) => this.assertClientVisible(tx, link.tenantId, link.entityId), {
      tenantId: link.tenantId,
    });
    return this.pdfs.quotation(link.tenantId, link.entityId);
  }

  async publicRespond(token: string, input: RespondQuotationInput): Promise<PublicQuotationDto> {
    const link = await this.links.resolve(token);
    return this.db.tenant(
      async (tx) => {
        const q = await this.loadForAction(tx, link.tenantId, link.entityId, true);
        if (q.status === 'DRAFT') throw notFound('Quotation');
        const profile = await this.profile(tx, link.tenantId);
        const today = todayIso(profile.timezone);
        this.assertAwaitingDecision(q, today);
        await this.applyDecision(tx, q, {
          status: decisionStatus(input.decision),
          byName: input.name,
          reason: input.reason,
          via: 'link',
          auditActor: { userId: null, name: `${input.name} (client)` },
        });
        return this.clientView(tx, link.tenantId, q.id, profile, today);
      },
      { tenantId: link.tenantId },
    );
  }

  // ─────────────────────────── Client portal (exported) ───────────────────────────

  /** Client-visible quotations of one client — latest sent version of each chain. */
  listForClient(tenantId: string, clientId: string): Promise<ClientQuotationSummaryDto[]> {
    if (!isUuid(tenantId) || !isUuid(clientId)) return Promise.resolve([]);
    return this.db.tenant(
      async (tx) => {
        const profile = await this.profile(tx, tenantId);
        const today = todayIso(profile.timezone);
        await this.expireDue(tx, tenantId, today);
        const rows = await tx.quotation.findMany({
          where: {
            AND: [
              { tenantId, clientId, deletedAt: null, status: { in: [...CLIENT_VISIBLE_QUOTATION_STATUSES] } },
              notSupersededWhere,
            ],
          },
          include: { nextVersion: nextVersionSelect },
          orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
          take: 200,
        });
        return rows.map((r) => {
          const status = effectiveQuotationStatus(r.status, dateOnly(r.validUntil)!, today);
          return {
            id: r.id,
            number: r.number,
            title: r.title,
            status,
            version: r.version,
            issueDate: dateOnly(r.issueDate)!,
            validUntil: dateOnly(r.validUntil)!,
            currency: r.currency,
            total: money(r.total)!,
            sentAt: r.sentAt?.toISOString() ?? null,
            respondedAt: r.respondedAt?.toISOString() ?? null,
            canRespond: status === 'SENT' && !isSupersededBy(r.nextVersion),
          };
        });
      },
      { tenantId },
    );
  }

  getForClient(tenantId: string, clientId: string, quotationId: string): Promise<ClientQuotationDetailDto> {
    if (!isUuid(tenantId) || !isUuid(clientId) || !isUuid(quotationId))
      return Promise.reject(notFound('Quotation'));
    return this.db.tenant(
      async (tx) => {
        await this.assertClientVisible(tx, tenantId, quotationId, clientId);
        const profile = await this.profile(tx, tenantId);
        const today = todayIso(profile.timezone);
        await this.expireDue(tx, tenantId, today, quotationId);
        return { id: quotationId, ...(await this.clientView(tx, tenantId, quotationId, profile, today)) };
      },
      { tenantId },
    );
  }

  /** PDF of a client-visible quotation (for portal downloads). */
  async pdfForClient(tenantId: string, clientId: string, quotationId: string): Promise<PdfFile> {
    if (!isUuid(tenantId) || !isUuid(clientId) || !isUuid(quotationId)) throw notFound('Quotation');
    await this.db.tenant((tx) => this.assertClientVisible(tx, tenantId, quotationId, clientId), { tenantId });
    return this.pdfs.quotation(tenantId, quotationId);
  }

  /** Accept / decline from the client portal — same rules as the public share link. */
  respondAsClient(p: {
    tenantId: string;
    clientId: string;
    quotationId: string;
    decision: QuotationDecision;
    actorName: string;
    actorMembershipId?: string | null;
    reason?: string | null;
  }): Promise<ClientQuotationDetailDto> {
    if (!isUuid(p.tenantId) || !isUuid(p.clientId) || !isUuid(p.quotationId))
      return Promise.reject(notFound('Quotation'));
    const name = p.actorName?.trim().slice(0, 120);
    if (!name) return Promise.reject(badRequest('A name is required to respond', 'VALIDATION_ERROR', 'name'));
    return this.db.tenant(
      async (tx) => {
        const q = await this.loadForAction(tx, p.tenantId, p.quotationId, true);
        if (q.clientId !== p.clientId || q.status === 'DRAFT') throw notFound('Quotation');
        const profile = await this.profile(tx, p.tenantId);
        const today = todayIso(profile.timezone);
        this.assertAwaitingDecision(q, today);
        await this.applyDecision(tx, q, {
          status: decisionStatus(p.decision),
          byName: name,
          reason: p.reason?.trim().slice(0, 1000) || null,
          via: 'portal',
          actorMembershipId: p.actorMembershipId ?? null,
          auditActor: { userId: currentAuth()?.userId ?? null, name: `${name} (client)` },
        });
        return { id: q.id, ...(await this.clientView(tx, p.tenantId, q.id, profile, today)) };
      },
      { tenantId: p.tenantId },
    );
  }

  // ─────────────────────────── Internals ───────────────────────────

  private async profile(tx: Tx, tenantId: string): Promise<CompanyProfile> {
    return assertFound(await tx.companyProfile.findUnique({ where: { tenantId } }), 'Company profile');
  }

  /** Persists EXPIRED for sent quotations past their validity (cheap; runs on reads). */
  private async expireDue(tx: Tx, tenantId: string, today: string, id?: string) {
    await tx.quotation.updateMany({
      where: {
        tenantId,
        status: 'SENT',
        deletedAt: null,
        validUntil: { lt: dbDate(today) },
        ...(id ? { id } : {}),
      },
      data: { status: 'EXPIRED' },
    });
  }

  /** Row lock serialising concurrent actions (send, decide, convert) on one quotation. */
  private async lock(tx: Tx, tenantId: string, id: string) {
    if (!isUuid(id)) throw notFound('Quotation');
    await tx.$queryRaw`SELECT id FROM quotations WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  }

  private async loadForAction(tx: Tx, tenantId: string, id: string, lock = false): Promise<ActionRow> {
    if (lock) await this.lock(tx, tenantId, id);
    if (!isUuid(id)) throw notFound('Quotation');
    return assertFound(
      await tx.quotation.findFirst({ where: { id, tenantId, deletedAt: null }, include: actionInclude }),
      'Quotation',
    );
  }

  private async assertClientVisible(tx: Tx, tenantId: string, id: string, clientId?: string) {
    const q = await tx.quotation.findFirst({
      where: { id, tenantId, deletedAt: null, status: { not: 'DRAFT' }, ...(clientId ? { clientId } : {}) },
      select: { id: true },
    });
    if (!q) throw notFound('Quotation');
  }

  private async loadClient(tx: Tx, tenantId: string, clientId: string) {
    const client = await tx.client.findFirst({ where: { id: clientId, tenantId, deletedAt: null } });
    if (!client) throw badRequest('Client not found', 'INVALID_CLIENT', 'clientId');
    return client;
  }

  private async checkLead(tx: Tx, tenantId: string, leadId: string | null | undefined) {
    if (!leadId) return;
    const lead = await tx.lead.findFirst({
      where: { id: leadId, tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!lead) throw badRequest('Lead not found', 'INVALID_LEAD', 'leadId');
  }

  private async checkProject(
    tx: Tx,
    tenantId: string,
    projectId: string | null | undefined,
    clientId: string,
  ) {
    if (!projectId) return;
    const project = await tx.project.findFirst({
      where: { id: projectId, tenantId, deletedAt: null },
      select: { clientId: true },
    });
    if (!project) throw badRequest('Project not found', 'INVALID_PROJECT', 'projectId');
    if (project.clientId && project.clientId !== clientId)
      throw badRequest('Project belongs to a different client', 'INVALID_PROJECT', 'projectId');
  }

  /** Only sent, unexpired, current versions can be accepted or declined. */
  private assertAwaitingDecision(q: ActionRow, today: string) {
    const status = effectiveQuotationStatus(q.status, dateOnly(q.validUntil)!, today);
    if (status === 'EXPIRED')
      throw conflict(
        `This quotation expired on ${formatDocDate(dateOnly(q.validUntil)!)} and can no longer be accepted`,
        'QUOTATION_EXPIRED',
      );
    if (status === 'DRAFT') throw conflict('This quotation has not been sent yet', 'QUOTATION_NOT_SENT');
    if (status !== 'SENT')
      throw conflict(
        `This quotation has already been ${CLOSED_VERB[status] ?? status.toLowerCase()}`,
        'QUOTATION_ALREADY_DECIDED',
      );
    if (isSupersededBy(q.nextVersion))
      throw conflict(
        'A newer version of this quotation has been sent — please respond to that version',
        'QUOTATION_SUPERSEDED',
      );
  }

  /** Accepted quotations convert; a sent one only with `force` (e.g. approved over the phone). */
  private assertConvertible(q: ActionRow, today: string, force: boolean) {
    const status = effectiveQuotationStatus(q.status, dateOnly(q.validUntil)!, today);
    if (status === 'ACCEPTED' || status === 'CONVERTED') return;
    if (status === 'SENT') {
      if (isSupersededBy(q.nextVersion))
        throw conflict(
          'A newer version of this quotation has been sent — convert that version instead',
          'QUOTATION_SUPERSEDED',
        );
      if (force) return;
      throw conflict(
        'The client has not accepted this quotation yet — mark it as accepted, or convert anyway',
        'QUOTATION_NOT_ACCEPTED',
      );
    }
    throw conflict(
      `Only accepted quotations can be converted (this one is ${status.toLowerCase()})`,
      'QUOTATION_NOT_ACCEPTED',
    );
  }

  private async applyDecision(
    tx: Tx,
    q: ActionRow,
    d: {
      status: 'ACCEPTED' | 'REJECTED';
      byName: string;
      reason?: string | null;
      via: DecisionVia;
      actorMembershipId?: string | null;
      auditActor?: { userId: string | null; name: string };
    },
  ) {
    const updated = await tx.quotation.updateMany({
      where: { id: q.id, tenantId: q.tenantId, status: 'SENT', deletedAt: null },
      data: {
        status: d.status,
        respondedAt: new Date(),
        respondedByName: d.byName,
        rejectionReason: d.status === 'REJECTED' ? (d.reason ?? null) : null,
      },
    });
    if (updated.count !== 1)
      throw conflict(
        'This quotation was updated in the meantime — reload and try again',
        'CONCURRENT_UPDATE',
      );
    const accepted = d.status === 'ACCEPTED';
    const via =
      d.via === 'link'
        ? ' via the share link'
        : d.via === 'portal'
          ? ' in the client portal'
          : ' (recorded by staff)';
    await this.audit.record(tx, {
      tenantId: q.tenantId,
      action: accepted ? 'quotation.accepted' : 'quotation.rejected',
      entityType: 'quotation',
      entityId: q.id,
      summary: `${d.byName} ${accepted ? 'accepted' : 'declined'} quotation ${q.number}${via}${d.reason ? ` — ${d.reason}` : ''}`,
      changes: { status: { from: 'SENT', to: d.status } },
      // Public flows have no signed-in user: the audit actor is the client's typed name.
      ...(d.auditActor ? { actor: d.auditActor as { userId: string; name: string } } : {}),
    });
    await this.events.publish(
      tx,
      accepted ? 'quotation.accepted' : 'quotation.rejected',
      {
        quotationId: q.id,
        number: q.number,
        clientId: q.clientId,
        total: money(q.total)!,
        currency: q.currency,
        respondedByName: d.byName,
        reason: d.reason ?? null,
        via: d.via,
        actorMembershipId: d.actorMembershipId ?? null,
      },
      { tenantId: q.tenantId },
    );
    await notifyQuotationDecision(tx, {
      tenantId: q.tenantId,
      quotation: {
        id: q.id,
        number: q.number,
        title: q.title,
        createdById: q.createdById,
        total: q.total,
        currency: q.currency,
        clientName: q.client.name,
      },
      decision: d.status,
      byName: d.byName,
      reason: d.reason,
      actorMembershipId: d.actorMembershipId,
    });
  }

  private linkDto(link: ShareLink): QuotationShareLinkDto {
    const active = this.links.isActive(link);
    return {
      url: active && can('quotations.send') ? this.links.urlOf(link) : null,
      active,
      createdAt: link.createdAt.toISOString(),
      expiresAt: link.expiresAt?.toISOString() ?? null,
      revokedAt: link.revokedAt?.toISOString() ?? null,
      viewCount: link.viewCount,
      lastViewedAt: link.lastViewedAt?.toISOString() ?? null,
    };
  }

  private async clientView(
    tx: Tx,
    tenantId: string,
    id: string,
    profile: CompanyProfile,
    today: string,
  ): Promise<PublicQuotationDto> {
    const q = assertFound(
      await tx.quotation.findFirst({
        where: { id, tenantId, deletedAt: null },
        include: { client: true, items: { orderBy: { position: 'asc' } }, nextVersion: nextVersionSelect },
      }),
      'Quotation',
    );
    const quotation = toPublicDocument(toQuotationDocumentDto(q, profile, today));
    const superseded = isSupersededBy(q.nextVersion);
    return {
      company: toBrandingDto(profile),
      quotation,
      canRespond: quotation.status === 'SENT' && !superseded,
      superseded,
    };
  }

  private async detail(
    tx: Tx,
    tenantId: string,
    id: string,
    profile: CompanyProfile,
    today: string,
  ): Promise<QuotationDetailDto> {
    const q = assertFound(
      await tx.quotation.findFirst({ where: { id, tenantId, deletedAt: null }, include: detailInclude }),
      'Quotation',
    );
    const base = quotationBaseNumber(q.number);
    const [lead, chain, link, creator] = await Promise.all([
      q.leadId
        ? tx.lead.findFirst({ where: { id: q.leadId, tenantId }, select: { id: true, title: true } })
        : null,
      tx.quotation.findMany({
        where: { tenantId, deletedAt: null, OR: [{ number: base }, { number: { startsWith: `${base}-v` } }] },
        select: {
          id: true,
          number: true,
          version: true,
          status: true,
          total: true,
          issueDate: true,
          validUntil: true,
          sentAt: true,
          createdAt: true,
        },
        orderBy: { version: 'asc' },
      }),
      this.links.latest(tx, tenantId, q.id),
      q.createdById
        ? tx.membership.findFirst({ where: { id: q.createdById, tenantId }, include: memberInclude })
        : null,
    ]);
    const doc = toQuotationDocumentDto(q, profile, today);
    const primary = q.client.contacts[0] ?? null;
    const next = q.nextVersion && !q.nextVersion.deletedAt ? q.nextVersion : null;
    return {
      ...toQuotationListDto(
        { ...q, client: { name: q.client.name }, project: q.project ? { name: q.project.name } : null },
        today,
      ),
      ...doc,
      client: {
        id: q.client.id,
        name: q.client.name,
        email: q.client.email,
        gstin: q.client.gstin,
        stateCode: q.client.stateCode,
        country: q.client.country,
        primaryContact: primary ? { name: primary.name, email: primary.email } : null,
      },
      lead,
      project: q.project,
      previousVersionId: q.previousVersionId,
      nextVersion: next
        ? { id: next.id, number: next.number, version: next.version, status: next.status }
        : null,
      versions: chain.map((v) => ({
        id: v.id,
        number: v.number,
        version: v.version,
        status: effectiveQuotationStatus(v.status, dateOnly(v.validUntil)!, today),
        total: money(v.total)!,
        issueDate: dateOnly(v.issueDate)!,
        sentAt: v.sentAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
      })),
      shareLink: link ? this.linkDto(link) : null,
      convertedInvoice: q.convertedInvoice
        ? { ...q.convertedInvoice, total: money(q.convertedInvoice.total)! }
        : null,
      defaultRecipient: primary?.email ?? q.client.email ?? null,
      createdBy: toMemberRef(creator),
    };
  }
}

const decisionStatus = (d: QuotationDecision): 'ACCEPTED' | 'REJECTED' =>
  d === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
