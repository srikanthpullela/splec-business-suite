import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Tx } from '../../core/db/db.service';

export interface PortalNotice {
  recipientId: string;
  /** Always prefixed with `portal.` — client users only ever receive portal notifications. */
  type: `portal.${string}`;
  title: string;
  body?: string | null;
  link?: string | null;
  data?: Record<string, unknown>;
  /** Idempotency key: a recipient never gets two notifications with the same key. */
  dedupeKey: string;
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Recipient lookup + idempotent creation of in-app notifications for the client portal. */
@Injectable()
export class PortalNotifier {
  /** Active portal users of a client. */
  async clientRecipients(tx: Tx, tenantId: string, clientId: string): Promise<string[]> {
    const rows = await tx.clientPortalAccess.findMany({
      where: { tenantId, clientId, membership: { status: 'ACTIVE' } },
      select: { membershipId: true },
      take: 200,
    });
    return rows.map((r) => r.membershipId);
  }

  /** Active team members (never client users) among `ids`, plus — optionally — everyone who manages the portal. */
  async staffRecipients(tx: Tx, tenantId: string, ids: (string | null | undefined)[], opts: { portalManagers?: boolean } = {}): Promise<string[]> {
    const wanted = [...new Set(ids.filter((v): v is string => !!v))];
    const or: Prisma.MembershipWhereInput[] = [];
    if (wanted.length) or.push({ id: { in: wanted } });
    if (opts.portalManagers) or.push({ isOwner: true }, { role: { permissions: { has: 'portal.manage' } } });
    if (!or.length) return [];
    const rows = await tx.membership.findMany({
      where: { tenantId, status: 'ACTIVE', portalAccess: { is: null }, role: { key: { not: 'client' } }, OR: or },
      select: { id: true },
      take: 200,
    });
    return rows.map((r) => r.id);
  }

  /** Creates notifications, skipping recipients that already received one with the same dedupe key. */
  async notify(tx: Tx, tenantId: string, notices: PortalNotice[]): Promise<number> {
    const unique = new Map<string, PortalNotice>();
    for (const n of notices) unique.set(`${n.recipientId}|${n.dedupeKey}`, n);
    if (!unique.size) return 0;
    const list = [...unique.values()];
    const keys = [...new Set(list.map((n) => n.dedupeKey))];
    const existing = await tx.notification.findMany({
      where: {
        tenantId,
        recipientId: { in: [...new Set(list.map((n) => n.recipientId))] },
        OR: keys.map((k) => ({ data: { path: ['dedupeKey'], equals: k } })),
      },
      select: { recipientId: true, data: true },
    });
    const seen = new Set(existing.map((e) => `${e.recipientId}|${(e.data as { dedupeKey?: unknown } | null)?.dedupeKey}`));
    const fresh = list.filter((n) => !seen.has(`${n.recipientId}|${n.dedupeKey}`));
    if (!fresh.length) return 0;
    await tx.notification.createMany({
      data: fresh.map((n) => ({
        tenantId,
        recipientId: n.recipientId,
        type: n.type,
        title: truncate(n.title, 250),
        body: n.body ? truncate(n.body, 500) : null,
        link: n.link ?? null,
        data: { ...(n.data ?? {}), dedupeKey: n.dedupeKey } as Prisma.InputJsonObject,
      })),
    });
    return fresh.length;
  }
}
