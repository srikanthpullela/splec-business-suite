import { Injectable, Logger } from '@nestjs/common';
import type { DomainEventEnvelope, DomainEventType } from '@splec/shared';

export type EventHandler = (event: DomainEventEnvelope) => Promise<void>;

interface Registration {
  name: string;
  type: DomainEventType | '*';
  handler: EventHandler;
}

/**
 * In-process subscriber registry used by the outbox dispatcher. Modules subscribe in
 * `onModuleInit`. Handlers MUST be idempotent (delivery is at-least-once) — use
 * `event.id` as the idempotency key.
 */
@Injectable()
export class EventBus {
  private readonly logger = new Logger('EventBus');
  private readonly registrations: Registration[] = [];

  subscribe(type: DomainEventType | '*', name: string, handler: EventHandler) {
    this.registrations.push({ type, name, handler });
  }

  async dispatch(event: DomainEventEnvelope): Promise<void> {
    const handlers = this.registrations.filter((r) => r.type === '*' || r.type === event.type);
    const errors: string[] = [];
    for (const h of handlers) {
      try {
        await h.handler(event);
      } catch (err) {
        this.logger.warn(`Handler ${h.name} failed for ${event.type} ${event.id}: ${(err as Error).message}`);
        errors.push(`${h.name}: ${(err as Error).message}`);
      }
    }
    if (errors.length) throw new Error(errors.join('; ').slice(0, 1000));
  }
}
