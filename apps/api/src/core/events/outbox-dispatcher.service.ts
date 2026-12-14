import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { DomainEventEnvelope, DomainEventType } from '@splec/shared';
import { loadEnv } from '../config/env';
import { Db } from '../db/db.service';
import { EventBus } from './event-bus';

const MAX_ATTEMPTS = 8;
const BATCH = 25;

interface ClaimedRow {
  id: string;
  tenant_id: string;
  type: string;
  payload: Record<string, unknown>;
  actor_user_id: string | null;
  attempts: number;
  created_at: Date;
}

/**
 * Polls the outbox with `FOR UPDATE SKIP LOCKED` (safe with multiple API instances),
 * leases events for 5 minutes, dispatches them to subscribers and retries with
 * exponential backoff. Swap for BullMQ when throughput requires it (see ADR-0003).
 */
@Injectable()
export class OutboxDispatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Outbox');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly bus: EventBus,
  ) {}

  onApplicationBootstrap() {
    const interval = loadEnv().OUTBOX_POLL_MS;
    if (interval > 0) {
      this.timer = setInterval(() => void this.tick(), interval);
      this.logger.log(`Outbox polling every ${interval} ms`);
    } else this.logger.log('Outbox polling is disabled; events will not be dispatched automatically');
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.drain();
    } catch (err) {
      this.logger.error(`Dispatch loop failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Processes all currently due events. Exposed for tests. Returns number processed. */
  async drain(maxBatches = 10): Promise<number> {
    let processed = 0;
    for (let i = 0; i < maxBatches; i++) {
      const rows = await this.db.system('outbox: claim due events', (tx) =>
        tx.$queryRaw<ClaimedRow[]>`
          UPDATE outbox_events SET status = 'PROCESSING', attempts = attempts + 1,
                 available_at = now() + interval '5 minutes'
          WHERE id IN (
            SELECT id FROM outbox_events
            WHERE status IN ('PENDING', 'PROCESSING') AND available_at <= now()
            ORDER BY created_at
            LIMIT ${BATCH}
            FOR UPDATE SKIP LOCKED
          )
          RETURNING id, tenant_id, type, payload, actor_user_id, attempts, created_at`,
      );
      if (!rows.length) break;
      for (const row of rows) {
        await this.handle(row);
        processed++;
      }
    }
    return processed;
  }

  private async handle(row: ClaimedRow) {
    const event: DomainEventEnvelope = {
      id: row.id,
      type: row.type as DomainEventType,
      tenantId: row.tenant_id,
      occurredAt: new Date(row.created_at).toISOString(),
      actorUserId: row.actor_user_id,
      data: row.payload,
    };
    try {
      await this.bus.dispatch(event);
      await this.db.system('outbox: mark processed', (tx) =>
        tx.outboxEvent.update({ where: { id: row.id }, data: { status: 'PROCESSED', processedAt: new Date(), lastError: null } }),
      );
    } catch (err) {
      const failed = row.attempts >= MAX_ATTEMPTS;
      const backoffSec = Math.min(3600, 5 * 2 ** row.attempts);
      await this.db.system('outbox: schedule retry', (tx) =>
        tx.outboxEvent.update({
          where: { id: row.id },
          data: {
            status: failed ? 'FAILED' : 'PENDING',
            availableAt: new Date(Date.now() + backoffSec * 1000),
            lastError: (err as Error).message.slice(0, 2000),
          },
        }),
      );
    }
  }
}
