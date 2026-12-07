import type { Prisma } from '@prisma/client';
import type { Tx } from '../../core/db/db.service';
import { formatMoney } from './pdf/pdf-format';

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface DecisionNotice {
  tenantId: string;
  quotation: {
    id: string;
    number: string;
    title: string;
    createdById: string | null;
    total: Prisma.Decimal | string;
    currency: string;
    clientName: string;
  };
  decision: 'ACCEPTED' | 'REJECTED';
  /** Who decided: the client's typed name, or the staff member who recorded it. */
  byName: string;
  reason?: string | null;
  /** Membership that made the change (not notified about their own action). */
  actorMembershipId?: string | null;
}

/**
 * In-app notifications for a quotation decision: the quotation's creator and everyone who can send
 * quotations. Written in the same transaction as the decision and idempotent per quotation + decision.
 */
export async function notifyQuotationDecision(tx: Tx, n: DecisionNotice): Promise<number> {
  const recipients = await tx.membership.findMany({
    where: {
      tenantId: n.tenantId,
      status: 'ACTIVE',
      OR: [
        ...(n.quotation.createdById ? [{ id: n.quotation.createdById }] : []),
        { isOwner: true },
        { role: { permissions: { has: 'quotations.send' } } },
      ],
    },
    select: { id: true },
    take: 500,
  });
  const ids = recipients.map((r) => r.id).filter((id) => id !== n.actorMembershipId);
  if (!ids.length) return 0;
  const type = n.decision === 'ACCEPTED' ? 'quotation.accepted' : 'quotation.rejected';
  const dedupeKey = `${type}:${n.quotation.id}`;
  const existing = await tx.notification.findMany({
    where: {
      tenantId: n.tenantId,
      recipientId: { in: ids },
      data: { path: ['dedupeKey'], equals: dedupeKey },
    },
    select: { recipientId: true },
  });
  const done = new Set(existing.map((e) => e.recipientId));
  const fresh = ids.filter((id) => !done.has(id));
  if (!fresh.length) return 0;
  const verb = n.decision === 'ACCEPTED' ? 'accepted' : 'declined';
  const title = truncate(`${n.byName} ${verb} quotation ${n.quotation.number}`, 250);
  const body = truncate(
    [
      n.quotation.clientName,
      n.quotation.title,
      formatMoney(String(n.quotation.total), n.quotation.currency),
      n.reason ? `“${n.reason}”` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    500,
  );
  await tx.notification.createMany({
    data: fresh.map((recipientId) => ({
      tenantId: n.tenantId,
      recipientId,
      type,
      title,
      body,
      link: `/finance/quotations/${n.quotation.id}`,
      data: { quotationId: n.quotation.id, decision: n.decision, dedupeKey } as Prisma.InputJsonObject,
    })),
  });
  return fresh.length;
}
