import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { DomainEventType } from '@splec/shared';
import { requestContext } from '../context/request-context';
import type { Tx } from '../db/db.service';

/**
 * Publishes domain events through the transactional outbox. Call inside the same
 * transaction as the business change so the event exists iff the change committed.
 */
@Injectable()
export class EventsService {
  async publish(tx: Tx, type: DomainEventType, data: Prisma.InputJsonObject, opts?: { tenantId?: string }) {
    const ctx = requestContext();
    const tenantId = opts?.tenantId ?? ctx.auth?.tenantId;
    if (!tenantId) throw new Error(`Cannot publish ${type} without a tenant`);
    await tx.outboxEvent.create({
      data: { tenantId, type, payload: data, actorUserId: ctx.auth?.userId ?? null },
    });
  }
}
