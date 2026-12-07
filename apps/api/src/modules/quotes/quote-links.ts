import { Injectable, NotFoundException } from '@nestjs/common';
import type { ShareLink } from '@prisma/client';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { loadEnv } from '../../core/config/env';
import { Db, type Tx } from '../../core/db/db.service';

export const QUOTE_LINK_ENTITY = 'quotation';
/** base64url of 32 bytes. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const invalidLink = () =>
  new NotFoundException({ message: 'This link is invalid or is no longer active.', code: 'NOT_FOUND' });

/**
 * Public, revocable, expiring quotation links (`/q/<token>`).
 *
 * The 32-byte token is an HMAC of the link id under a server-side key, and only its SHA-256 is stored:
 * a database leak reveals no usable links, yet the app can show the same link again (copy link,
 * re-send) instead of having to rotate it every time.
 */
@Injectable()
export class QuoteShareLinks {
  private readonly appUrl = loadEnv().APP_URL.replace(/\/$/, '');
  private readonly key = createHmac('sha256', loadEnv().ENCRYPTION_KEY)
    .update('splec:quotation-share-link:v1')
    .digest();

  constructor(private readonly db: Db) {}

  tokenFor(linkId: string): string {
    return createHmac('sha256', this.key).update(linkId).digest('base64url');
  }

  hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  url(token: string): string {
    return `${this.appUrl}/q/${token}`;
  }

  /** URL of a stored link, or null when it can't be re-derived (e.g. after an encryption key rotation). */
  urlOf(link: Pick<ShareLink, 'id' | 'tokenHash'>): string | null {
    const token = this.tokenFor(link.id);
    const a = Buffer.from(this.hash(token));
    const b = Buffer.from(link.tokenHash);
    return a.length === b.length && timingSafeEqual(a, b) ? this.url(token) : null;
  }

  isActive(link: Pick<ShareLink, 'revokedAt' | 'expiresAt'>, now = new Date()): boolean {
    return !link.revokedAt && (!link.expiresAt || link.expiresAt > now);
  }

  latest(tx: Tx, tenantId: string, quotationId: string) {
    return tx.shareLink.findFirst({
      where: { tenantId, entityType: QUOTE_LINK_ENTITY, entityId: quotationId },
      orderBy: { createdAt: 'desc' },
    });
  }

  active(tx: Tx, tenantId: string, quotationId: string, now = new Date()) {
    return tx.shareLink.findFirst({
      where: {
        tenantId,
        entityType: QUOTE_LINK_ENTITY,
        entityId: quotationId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(
    tx: Tx,
    p: { tenantId: string; quotationId: string; expiresAt: Date; createdById: string | null },
  ) {
    const id = randomUUID();
    const token = this.tokenFor(id);
    const link = await tx.shareLink.create({
      data: {
        id,
        tenantId: p.tenantId,
        entityType: QUOTE_LINK_ENTITY,
        entityId: p.quotationId,
        tokenHash: this.hash(token),
        expiresAt: p.expiresAt,
        createdById: p.createdById,
      },
    });
    return { link, url: this.url(token) };
  }

  async revokeAll(tx: Tx, tenantId: string, quotationId: string): Promise<number> {
    const res = await tx.shareLink.updateMany({
      where: { tenantId, entityType: QUOTE_LINK_ENTITY, entityId: quotationId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return res.count;
  }

  /** Public lookup before any tenant context exists. Invalid / revoked / expired links are all 404s. */
  async resolve(token: string): Promise<ShareLink> {
    if (!TOKEN_RE.test(token)) throw invalidLink();
    const link = await this.db.system('quote share-link lookup', (tx) =>
      tx.shareLink.findUnique({ where: { tokenHash: this.hash(token) } }),
    );
    if (!link || link.entityType !== QUOTE_LINK_ENTITY || link.revokedAt) throw invalidLink();
    if (link.expiresAt && link.expiresAt <= new Date()) {
      throw new NotFoundException({
        message: 'This quotation link has expired. Ask the sender for an updated quotation.',
        code: 'LINK_EXPIRED',
      });
    }
    return link;
  }
}
