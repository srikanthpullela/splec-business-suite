import { Injectable, NotFoundException } from '@nestjs/common';
import { PAY_LINK_MAX_ACTIVE, PAY_LINK_TTL_DAYS, type PayLinkDto } from '@splec/shared';
import { AuditService } from '../../core/audit/audit.service';
import { currentAuth } from '../../core/context/request-context';
import { CryptoService } from '../../core/crypto/crypto.service';
import { Db } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { OPEN_INVOICE_STATUSES } from '../finance/finance.utils';
import { payLinkUrl } from './razorpay.utils';

export const PAY_LINK_ENTITY = 'invoice';
const DAY_MS = 86_400_000;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{20,200}$/;

export interface ResolvedPayLink {
  linkId: string;
  tenantId: string;
  invoiceId: string;
  expiresAt: Date | null;
}

export const invalidPayLink = () =>
  new NotFoundException({
    message: 'This payment link is invalid or has been revoked.',
    code: 'PAY_LINK_INVALID',
  });
const expiredPayLink = () =>
  new NotFoundException({
    message: 'This payment link has expired. Ask the company for a new one.',
    code: 'PAY_LINK_EXPIRED',
  });

/**
 * Public, revocable, expiring invoice payment links (`/pay/:token`). Tokens are 256-bit random values;
 * only their SHA-256 hash is stored, so a link can't be shown again — each call issues a fresh link and
 * only the newest few stay active per invoice.
 */
@Injectable()
export class PayLinksService {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Issues a pay link for an issued, unpaid invoice of `tenantId` (no permission checks — callers authorise).
   * Revokes the oldest links beyond the newest {@link PAY_LINK_MAX_ACTIVE}.
   */
  getOrCreateInvoicePayLink(tenantId: string, invoiceId: string): Promise<PayLinkDto & { token: string }> {
    return this.db.tenant(
      async (tx) => {
        const inv = assertFound(
          await tx.invoice.findFirst({
            where: { id: invoiceId, tenantId },
            select: { id: true, number: true, status: true },
          }),
          'Invoice',
        );
        if (!(OPEN_INVOICE_STATUSES as readonly string[]).includes(inv.status)) {
          throw conflict(
            `Payment links are only available for issued, unpaid invoices (invoice is ${inv.status.toLowerCase().replace('_', ' ')})`,
            'INVOICE_NOT_PAYABLE',
          );
        }
        const token = this.crypto.randomToken(32);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + PAY_LINK_TTL_DAYS * DAY_MS);
        const link = await tx.shareLink.create({
          data: {
            tenantId,
            entityType: PAY_LINK_ENTITY,
            entityId: inv.id,
            tokenHash: this.crypto.sha256(token),
            expiresAt,
            createdById: currentAuth()?.membershipId ?? null,
          },
        });
        const active = await tx.shareLink.findMany({
          where: {
            tenantId,
            entityType: PAY_LINK_ENTITY,
            entityId: inv.id,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        const older = active
          .filter((l) => l.id !== link.id)
          .slice(PAY_LINK_MAX_ACTIVE - 1)
          .map((l) => l.id);
        if (older.length)
          await tx.shareLink.updateMany({ where: { tenantId, id: { in: older } }, data: { revokedAt: now } });
        await this.audit.record(tx, {
          tenantId,
          action: 'pay_link.created',
          entityType: 'invoice',
          entityId: inv.id,
          summary: `Created a payment link for invoice ${inv.number}${older.length ? ` (revoked ${older.length} older link${older.length === 1 ? '' : 's'})` : ''}`,
          changes: { shareLinkId: link.id, expiresAt: expiresAt.toISOString(), revokedOlder: older.length },
        });
        return { url: payLinkUrl(token), token, expiresAt: expiresAt.toISOString() };
      },
      { tenantId },
    );
  }

  /** Revokes every active pay link of the invoice. */
  revokeInvoicePayLinks(tenantId: string, invoiceId: string): Promise<{ revoked: number }> {
    return this.db.tenant(
      async (tx) => {
        const inv = assertFound(
          await tx.invoice.findFirst({
            where: { id: invoiceId, tenantId },
            select: { id: true, number: true },
          }),
          'Invoice',
        );
        const res = await tx.shareLink.updateMany({
          where: { tenantId, entityType: PAY_LINK_ENTITY, entityId: inv.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await this.audit.record(tx, {
          tenantId,
          action: 'pay_link.revoked',
          entityType: 'invoice',
          entityId: inv.id,
          summary: `Revoked ${res.count} payment link${res.count === 1 ? '' : 's'} for invoice ${inv.number}`,
          changes: { revoked: res.count },
        });
        return { revoked: res.count };
      },
      { tenantId },
    );
  }

  /** Public token → tenant + invoice (system lookup by hash). 404 when unknown, revoked, expired or the company is inactive. */
  async resolve(token: string): Promise<ResolvedPayLink> {
    if (typeof token !== 'string' || !TOKEN_FORMAT.test(token)) throw invalidPayLink();
    const link = await this.db.system('pay link lookup', (tx) =>
      tx.shareLink.findUnique({
        where: { tokenHash: this.crypto.sha256(token) },
        include: { tenant: { select: { status: true, deletedAt: true } } },
      }),
    );
    if (!link || link.entityType !== PAY_LINK_ENTITY || link.revokedAt) throw invalidPayLink();
    if (link.tenant.deletedAt || link.tenant.status === 'SUSPENDED' || link.tenant.status === 'CANCELLED')
      throw invalidPayLink();
    if (link.expiresAt && link.expiresAt <= new Date()) throw expiredPayLink();
    return { linkId: link.id, tenantId: link.tenantId, invoiceId: link.entityId, expiresAt: link.expiresAt };
  }
}
