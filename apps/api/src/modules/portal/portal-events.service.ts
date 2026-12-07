import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { DomainEventEnvelope, DomainEventType } from '@splec/shared';
import { Db, type Tx } from '../../core/db/db.service';
import { EventBus } from '../../core/events/event-bus';
import { formatAmount } from '../insights/insights.helpers';
import { PortalNotifier, type PortalNotice } from './portal-notifier.service';
import { portalTaskLink } from './portal.scope';

type Builder = (tx: Tx, event: DomainEventEnvelope) => Promise<PortalNotice[]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function str(data: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = data[k];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return null;
}

const uuidOf = (data: Record<string, unknown>, ...keys: string[]) => {
  const v = str(data, ...keys);
  return v && UUID.test(v) ? v : null;
};

const day = (d: Date) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);

/**
 * Turns domain events into in-app notifications for client portal users, and guarantees that client
 * users never keep a notification meant for the team (internal links, internal comment excerpts…).
 *
 * Subscriptions are registered at application bootstrap — after every module's `onModuleInit` — so the
 * guard runs after all other notification handlers for the same event. Handlers are idempotent.
 */
@Injectable()
export class PortalEvents implements OnApplicationBootstrap {
  private readonly logger = new Logger('PortalEvents');

  constructor(
    private readonly db: Db,
    private readonly bus: EventBus,
    private readonly notifier: PortalNotifier,
  ) {}

  onApplicationBootstrap() {
    const on = (type: DomainEventType, build: Builder) =>
      this.bus.subscribe(type, `portal.notifications.${type}`, async (event) => {
        await this.handle(event, build);
      });
    on('invoice.issued', (tx, e) => this.invoiceIssued(tx, e));
    on('quotation.sent', (tx, e) => this.quotationSent(tx, e));
    on('milestone.completed', (tx, e) => this.milestoneCompleted(tx, e));
    on('task.status_changed', (tx, e) => this.taskDone(tx, e, false));
    on('task.completed', (tx, e) => this.taskDone(tx, e, true));
    this.bus.subscribe('*', 'portal.notifications.guard', async (event) => {
      await this.guard(event);
    });
  }

  /** Builds + persists notifications for one event. Public for tests. */
  async handle(event: DomainEventEnvelope, build: Builder): Promise<number> {
    return this.db.tenant(async (tx) => this.notifier.notify(tx, event.tenantId, await build(tx, event)), { tenantId: event.tenantId });
  }

  /** Client users only ever receive `portal.*` notifications: drop anything else addressed to them for this event. */
  async guard(event: DomainEventEnvelope): Promise<number> {
    return this.db.tenant(
      async (tx) => {
        const clientUsers = await tx.membership.findMany({
          where: { tenantId: event.tenantId, OR: [{ portalAccess: { isNot: null } }, { role: { key: 'client' } }] },
          select: { id: true },
          take: 5000,
        });
        if (!clientUsers.length) return 0;
        const res = await tx.notification.deleteMany({
          where: {
            tenantId: event.tenantId,
            recipientId: { in: clientUsers.map((m) => m.id) },
            data: { path: ['eventId'], equals: event.id },
            NOT: { type: { startsWith: 'portal.' } },
          },
        });
        if (res.count) this.logger.log(`Withheld ${res.count} team notification(s) from client users for ${event.type} ${event.id}`);
        return res.count;
      },
      { tenantId: event.tenantId },
    );
  }

  private async invoiceIssued(tx: Tx, e: DomainEventEnvelope): Promise<PortalNotice[]> {
    const id = uuidOf(e.data, 'invoiceId', 'id');
    if (!id) return [];
    const inv = await tx.invoice.findFirst({
      where: { id, tenantId: e.tenantId, status: { notIn: ['DRAFT', 'CANCELLED'] } },
      select: { id: true, number: true, clientId: true, total: true, currency: true, dueDate: true },
    });
    if (!inv) return [];
    const recipients = await this.notifier.clientRecipients(tx, e.tenantId, inv.clientId);
    return recipients.map((recipientId) => ({
      recipientId,
      type: 'portal.invoice_issued',
      title: `New invoice ${inv.number}`,
      body: `${formatAmount(inv.total, inv.currency)} · due ${day(inv.dueDate)}`,
      link: `/portal/invoices/${inv.id}`,
      data: { invoiceId: inv.id, eventId: e.id },
      dedupeKey: `portal.invoice_issued:${inv.id}`,
    }));
  }

  private async quotationSent(tx: Tx, e: DomainEventEnvelope): Promise<PortalNotice[]> {
    const id = uuidOf(e.data, 'quotationId', 'id');
    if (!id) return [];
    const q = await tx.quotation.findFirst({
      where: { id, tenantId: e.tenantId, deletedAt: null, status: { not: 'DRAFT' } },
      select: { id: true, number: true, title: true, clientId: true, total: true, currency: true, validUntil: true },
    });
    if (!q) return [];
    const recipients = await this.notifier.clientRecipients(tx, e.tenantId, q.clientId);
    return recipients.map((recipientId) => ({
      recipientId,
      type: 'portal.quotation_sent',
      title: `New quotation ${q.number}: ${q.title}`,
      body: `${formatAmount(q.total, q.currency)} · valid until ${day(q.validUntil)}`,
      link: `/portal/quotes/${q.id}`,
      data: { quotationId: q.id, eventId: e.id },
      dedupeKey: `portal.quotation_sent:${e.id}`,
    }));
  }

  private async milestoneCompleted(tx: Tx, e: DomainEventEnvelope): Promise<PortalNotice[]> {
    const id = uuidOf(e.data, 'milestoneId', 'id');
    if (!id) return [];
    const ms = await tx.milestone.findFirst({
      where: { id, tenantId: e.tenantId, status: 'COMPLETED', project: { deletedAt: null, clientPortalVisible: true, clientId: { not: null } } },
      select: { id: true, name: true, completedAt: true, project: { select: { id: true, name: true, clientId: true } } },
    });
    if (!ms?.project.clientId) return [];
    const recipients = await this.notifier.clientRecipients(tx, e.tenantId, ms.project.clientId);
    return recipients.map((recipientId) => ({
      recipientId,
      type: 'portal.milestone_completed',
      title: `Milestone completed: ${ms.name}`,
      body: ms.project.name,
      link: `/portal/projects/${ms.project.id}`,
      data: { milestoneId: ms.id, projectId: ms.project.id, eventId: e.id },
      dedupeKey: `portal.milestone_completed:${ms.id}:${ms.completedAt?.toISOString() ?? e.id}`,
    }));
  }

  private async taskDone(tx: Tx, e: DomainEventEnvelope, completedEvent: boolean): Promise<PortalNotice[]> {
    if (!completedEvent && str(e.data, 'to', 'toStatus', 'newStatus', 'status') !== 'DONE') return [];
    const id = uuidOf(e.data, 'taskId', 'id');
    if (!id) return [];
    const t = await tx.task.findFirst({
      where: {
        id,
        tenantId: e.tenantId,
        deletedAt: null,
        clientVisible: true,
        status: 'DONE',
        project: { deletedAt: null, clientPortalVisible: true, clientId: { not: null } },
      },
      select: { id: true, number: true, title: true, type: true, projectId: true, completedAt: true, project: { select: { code: true, name: true, clientId: true } } },
    });
    if (!t?.project.clientId) return [];
    const recipients = await this.notifier.clientRecipients(tx, e.tenantId, t.project.clientId);
    const key = `${t.project.code}-${t.number}`;
    return recipients.map((recipientId) => ({
      recipientId,
      type: 'portal.task_completed',
      title: t.type === 'SUPPORT' ? `Request resolved: ${t.title}` : `${key} completed: ${t.title}`,
      body: t.project.name,
      link: portalTaskLink(t),
      data: { taskId: t.id, projectId: t.projectId, eventId: e.id },
      // task.status_changed(DONE) and task.completed describe the same fact.
      dedupeKey: `portal.task_done:${t.id}:${t.completedAt?.toISOString() ?? e.occurredAt.slice(0, 16)}`,
    }));
  }
}
