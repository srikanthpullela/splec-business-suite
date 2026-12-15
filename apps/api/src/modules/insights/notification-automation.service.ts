import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { DomainEventEnvelope, DomainEventType, PermissionKey } from '@splec/shared';
import { loadEnv } from '../../core/config/env';
import { Db, type Tx } from '../../core/db/db.service';
import { EventBus } from '../../core/events/event-bus';
import { MailService } from '../../core/mail/mail.service';
import { dateOnly } from '../../common/serialize';
import { formatAmount } from './insights.helpers';

interface Recipient {
  id: string;
  user: { email: string; firstName: string; lastName: string };
}

interface Draft {
  recipient: Recipient;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  data?: Record<string, unknown>;
  /** Idempotency key shared by several event types describing the same fact (defaults to the event id). */
  dedupeKey?: string;
  email?: { subject: string; text: string; actionLabel: string };
}

interface Actor {
  id: string;
  name: string;
}

type Builder = (tx: Tx, event: DomainEventEnvelope, actor: Actor | null) => Promise<Draft[]>;

const userSelect = { user: { select: { email: true, firstName: true, lastName: true } } } as const;
const recipientWhere = (tenantId: string): Prisma.MembershipWhereInput => ({ tenantId, status: 'ACTIVE' });

/** First non-empty string among the given payload keys. */
function str(data: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = data[k];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return null;
}

const isUuid = (v: string | null): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const name = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
const truncate = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Event-driven automation: turns outbox domain events into in-app notifications (and a few emails).
 * Handlers are idempotent — a notification with the same `data.eventId` (or `data.dedupeKey`) and
 * recipient is never created twice — and tolerate missing payload fields by loading entities by id.
 */
@Injectable()
export class NotificationAutomation implements OnModuleInit {
  private readonly logger = new Logger('NotificationAutomation');

  constructor(
    private readonly db: Db,
    private readonly bus: EventBus,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    const on = (type: DomainEventType, build: Builder) =>
      this.bus.subscribe(type, `insights.notifications.${type}`, async (event) => {
        await this.handle(event, build);
      });
    on('task.assigned', (tx, e, a) => this.taskAssigned(tx, e, a));
    on('task.commented', (tx, e, a) => this.taskCommented(tx, e, a));
    on('task.status_changed', (tx, e, a) => this.taskDone(tx, e, a, false));
    on('task.completed', (tx, e, a) => this.taskDone(tx, e, a, true));
    on('project.created', (tx, e, a) => this.projectCreated(tx, e, a));
    on('milestone.completed', (tx, e, a) => this.milestoneCompleted(tx, e, a));
    on('lead.converted', (tx, e, a) => this.leadConverted(tx, e, a));
    on('payment.received', (tx, e, a) => this.paymentReceived(tx, e, a));
    on('invoice.overdue', (tx, e) => this.invoiceOverdue(tx, e));
    on('member.joined', (tx, e, a) => this.memberJoined(tx, e, a));
    on('integration.error', (tx, e) => this.integrationError(tx, e));
    on('idea.created', (tx, e, a) => this.ideaCreated(tx, e, a));
    on('idea.commented', (tx, e, a) => this.ideaCommented(tx, e, a));
  }

  /** Builds + persists notifications for one event. Public for tests. */
  async handle(event: DomainEventEnvelope, build: Builder): Promise<number> {
    const created = await this.db.tenant(
      async (tx) => {
        const actorMembershipId = str(event.data, 'actorMembershipId');
        const actorRow = isUuid(actorMembershipId)
          ? await tx.membership.findFirst({ where: { tenantId: event.tenantId, id: actorMembershipId }, include: userSelect })
          : event.actorUserId
            ? await tx.membership.findFirst({ where: { tenantId: event.tenantId, userId: event.actorUserId }, include: userSelect })
            : null;
        const actor = actorRow ? { id: actorRow.id, name: name(actorRow.user) } : null;
        const drafts = await build(tx, event, actor);
        return this.persist(tx, event, drafts);
      },
      { tenantId: event.tenantId, userId: event.actorUserId ?? undefined },
    );
    const appUrl = loadEnv().APP_URL.replace(/\/$/, '');
    for (const d of created) {
      if (!d.email) continue;
      try {
        await this.mail.send({
          to: d.recipient.user.email,
          subject: d.email.subject,
          text: d.email.text,
          action: d.link ? { label: d.email.actionLabel, url: `${appUrl}${d.link}` } : undefined,
        });
      } catch (err) {
        this.logger.warn(`Email for ${event.type} ${event.id} failed: ${(err as Error).message}`);
      }
    }
    return created.length;
  }

  private async persist(tx: Tx, event: DomainEventEnvelope, drafts: Draft[]): Promise<Draft[]> {
    const unique = new Map<string, Draft>();
    for (const d of drafts) if (!unique.has(d.recipient.id)) unique.set(d.recipient.id, d);
    if (!unique.size) return [];
    // Staff notifications can contain internal details (comments, amounts, people) — never
    // address them to client-portal users; the portal module sends its own client-safe ones.
    const portalUsers = await tx.membership.findMany({
      where: { tenantId: event.tenantId, id: { in: [...unique.keys()] }, role: { key: 'client' } },
      select: { id: true },
    });
    for (const p of portalUsers) unique.delete(p.id);
    if (!unique.size) return [];
    const dedupeKeys = [...new Set([...unique.values()].map((d) => d.dedupeKey).filter((k): k is string => !!k))];
    const existing = await tx.notification.findMany({
      where: {
        tenantId: event.tenantId,
        recipientId: { in: [...unique.keys()] },
        OR: [{ data: { path: ['eventId'], equals: event.id } }, ...dedupeKeys.map((k) => ({ data: { path: ['dedupeKey'], equals: k } }))],
      },
      select: { recipientId: true },
    });
    for (const e of existing) unique.delete(e.recipientId);
    const fresh = [...unique.values()];
    if (!fresh.length) return [];
    await tx.notification.createMany({
      data: fresh.map((d) => ({
        tenantId: event.tenantId,
        recipientId: d.recipient.id,
        type: d.type,
        title: truncate(d.title, 250),
        body: d.body ? truncate(d.body, 500) : null,
        link: d.link ?? null,
        data: { ...(d.data ?? {}), eventId: event.id, eventType: event.type, ...(d.dedupeKey ? { dedupeKey: d.dedupeKey } : {}) } as Prisma.InputJsonObject,
      })),
    });
    return fresh;
  }

  // ───────────────────────────── Recipient helpers ─────────────────────────────

  private member(tx: Tx, tenantId: string, id: string | null | undefined): Promise<Recipient | null> {
    if (!isUuid(id ?? null)) return Promise.resolve(null);
    return tx.membership.findFirst({ where: { ...recipientWhere(tenantId), id: id! }, include: userSelect });
  }

  /** Active members holding any of the permissions (owners always qualify). */
  private withPermission(tx: Tx, tenantId: string, perms: PermissionKey[], extra: Prisma.MembershipWhereInput = {}): Promise<Recipient[]> {
    return tx.membership.findMany({
      where: { AND: [recipientWhere(tenantId), { OR: [{ isOwner: true }, { role: { permissions: { hasSome: perms } } }] }, extra] },
      include: userSelect,
      take: 500,
    });
  }

  private loadTask(tx: Tx, tenantId: string, data: Record<string, unknown>) {
    const id = str(data, 'taskId', 'id');
    if (!isUuid(id)) return Promise.resolve(null);
    return tx.task.findFirst({ where: { id, tenantId, deletedAt: null }, include: { project: { select: { code: true, name: true } } } });
  }

  // ───────────────────────────── Builders ─────────────────────────────

  private async taskAssigned(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const task = await this.loadTask(tx, e.tenantId, e.data);
    if (!task) return [];
    const assigneeId = str(e.data, 'assigneeMembershipId', 'assigneeId', 'toAssigneeId') ?? task.assigneeId;
    if (!assigneeId || assigneeId === actor?.id) return [];
    const recipient = await this.member(tx, e.tenantId, assigneeId);
    if (!recipient) return [];
    const key = `${task.project.code}-${task.number}`;
    const due = dateOnly(task.dueDate);
    const title = `You were assigned ${key}: ${task.title}`;
    const body = `${task.project.name}${due ? ` · due ${due}` : ''}${actor ? ` · assigned by ${actor.name}` : ''}`;
    return [
      {
        recipient,
        type: 'task.assigned',
        title,
        body,
        link: `/tasks?task=${task.id}`,
        data: { taskId: task.id, taskKey: key },
        email: { subject: `[${key}] ${task.title}`, text: `Hi ${recipient.user.firstName},\n\n${title}\n${body}`, actionLabel: 'Open task' },
      },
    ];
  }

  private async taskCommented(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const task = await this.loadTask(tx, e.tenantId, e.data);
    if (!task) return [];
    const commentId = str(e.data, 'commentId');
    const comment = isUuid(commentId) ? await tx.taskComment.findFirst({ where: { id: commentId, tenantId: e.tenantId }, select: { body: true, authorId: true } }) : null;
    const authorId = actor?.id ?? comment?.authorId ?? str(e.data, 'authorId');
    const key = `${task.project.code}-${task.number}`;
    const ids = [task.assigneeId, task.reporterId].filter((id): id is string => !!id && id !== authorId);
    const recipients = (await Promise.all([...new Set(ids)].map((id) => this.member(tx, e.tenantId, id)))).filter((r): r is Recipient => !!r);
    const who = actor?.name ?? 'Someone';
    const snippet = comment?.body ?? str(e.data, 'body', 'excerpt');
    return recipients.map((recipient) => ({
      recipient,
      type: 'task.commented',
      title: `${who} commented on ${key}: ${task.title}`,
      body: snippet ? truncate(snippet.replace(/\s+/g, ' '), 200) : task.project.name,
      link: `/tasks?task=${task.id}`,
      data: { taskId: task.id, taskKey: key, commentId },
    }));
  }

  private async taskDone(tx: Tx, e: DomainEventEnvelope, actor: Actor | null, completedEvent: boolean): Promise<Draft[]> {
    const to = str(e.data, 'to', 'toStatus', 'newStatus', 'status');
    if (!completedEvent && to !== 'DONE') return [];
    const task = await this.loadTask(tx, e.tenantId, e.data);
    if (!task || task.status !== 'DONE' || !task.reporterId || task.reporterId === actor?.id) return [];
    const recipient = await this.member(tx, e.tenantId, task.reporterId);
    if (!recipient) return [];
    const key = `${task.project.code}-${task.number}`;
    return [
      {
        recipient,
        type: 'task.completed',
        title: `${key} was completed: ${task.title}`,
        body: `${task.project.name}${actor ? ` · marked done by ${actor.name}` : ''}`,
        link: `/tasks?task=${task.id}`,
        data: { taskId: task.id, taskKey: key },
        // task.status_changed(DONE) and task.completed describe the same fact.
        dedupeKey: `task.done:${task.id}:${task.completedAt?.toISOString() ?? e.occurredAt.slice(0, 16)}`,
      },
    ];
  }

  private async projectCreated(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const id = str(e.data, 'projectId', 'id');
    if (!isUuid(id)) return [];
    const project = await tx.project.findFirst({ where: { id, tenantId: e.tenantId, deletedAt: null }, include: { client: { select: { name: true } } } });
    if (!project?.managerId || project.managerId === actor?.id) return [];
    const recipient = await this.member(tx, e.tenantId, project.managerId);
    if (!recipient) return [];
    return [
      {
        recipient,
        type: 'project.created',
        title: `You're the manager of a new project: ${project.name}`,
        body: [project.code, project.client?.name, actor ? `created by ${actor.name}` : null].filter(Boolean).join(' · '),
        link: `/projects/${project.id}`,
        data: { projectId: project.id },
      },
    ];
  }

  private async milestoneCompleted(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const id = str(e.data, 'milestoneId', 'id');
    if (!isUuid(id)) return [];
    const ms = await tx.milestone.findFirst({ where: { id, tenantId: e.tenantId }, include: { project: { select: { id: true, name: true, managerId: true, deletedAt: true } } } });
    if (!ms || ms.project.deletedAt || !ms.project.managerId || ms.project.managerId === actor?.id) return [];
    const recipient = await this.member(tx, e.tenantId, ms.project.managerId);
    if (!recipient) return [];
    return [
      {
        recipient,
        type: 'milestone.completed',
        title: `Milestone completed: ${ms.name}`,
        body: `${ms.project.name}${actor ? ` · by ${actor.name}` : ''}`,
        link: `/projects/${ms.project.id}`,
        data: { milestoneId: ms.id, projectId: ms.project.id },
      },
    ];
  }

  private async leadConverted(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const leadId = str(e.data, 'leadId', 'id');
    const lead = isUuid(leadId) ? await tx.lead.findFirst({ where: { id: leadId, tenantId: e.tenantId }, select: { id: true, title: true, convertedClientId: true } }) : null;
    const clientId = str(e.data, 'clientId') ?? lead?.convertedClientId ?? null;
    const client = isUuid(clientId) ? await tx.client.findFirst({ where: { id: clientId, tenantId: e.tenantId }, select: { id: true, name: true } }) : null;
    if (!lead && !client) return [];
    const recipients = await this.withPermission(tx, e.tenantId, ['clients.view'], {
      OR: [{ isOwner: true }, { role: { key: 'admin', permissions: { has: 'clients.view' } } }],
    });
    return recipients
      .filter((r) => r.id !== actor?.id)
      .map((recipient) => ({
        recipient,
        type: 'lead.converted',
        title: `Lead won: ${lead?.title ?? client?.name}`,
        body: `${client ? `${client.name} is now a client` : 'Converted to a client'}${actor ? ` · by ${actor.name}` : ''}`,
        link: client ? `/crm/clients/${client.id}` : `/crm/leads/${lead!.id}`,
        data: { leadId: lead?.id ?? null, clientId: client?.id ?? null },
      }));
  }

  private async paymentReceived(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const paymentId = str(e.data, 'paymentId', 'id');
    const payment = isUuid(paymentId)
      ? await tx.payment.findFirst({
          where: { id: paymentId, tenantId: e.tenantId },
          include: { invoice: { select: { id: true, number: true } }, client: { select: { name: true } } },
        })
      : null;
    const invoiceId = payment?.invoice?.id ?? str(e.data, 'invoiceId');
    const invoice =
      payment?.invoice ??
      (isUuid(invoiceId) ? await tx.invoice.findFirst({ where: { id: invoiceId, tenantId: e.tenantId }, select: { id: true, number: true } }) : null);
    const amount = payment?.amount ?? str(e.data, 'amount') ?? (typeof e.data.amount === 'number' ? e.data.amount : null);
    if (amount === null) return [];
    const currency = payment?.currency ?? str(e.data, 'currency') ?? 'INR';
    const formatted = formatAmount(amount, currency);
    const title = `Payment of ${formatted} received${invoice ? ` for ${invoice.number}` : ''}`;
    const body = [payment?.client?.name, payment?.method ? payment.method.replace(/_/g, ' ').toLowerCase() : null].filter(Boolean).join(' · ') || null;
    const link = invoice ? `/finance/invoices/${invoice.id}` : '/finance/payments';
    const recipients = await this.withPermission(tx, e.tenantId, ['finance.reports']);
    return recipients
      .filter((r) => r.id !== actor?.id)
      .map((recipient) => ({
        recipient,
        type: 'payment.received',
        title,
        body,
        link,
        data: { paymentId: payment?.id ?? paymentId, invoiceId: invoice?.id ?? null, amount: String(amount), currency },
        email: { subject: title, text: `Hi ${recipient.user.firstName},\n\n${title}.${body ? `\n${body}` : ''}`, actionLabel: invoice ? 'View invoice' : 'View payments' },
      }));
  }

  private async invoiceOverdue(tx: Tx, e: DomainEventEnvelope): Promise<Draft[]> {
    const id = str(e.data, 'invoiceId', 'id');
    if (!isUuid(id)) return [];
    const inv = await tx.invoice.findFirst({ where: { id, tenantId: e.tenantId }, include: { client: { select: { name: true } } } });
    if (!inv) return [];
    const recipients = await this.withPermission(tx, e.tenantId, ['invoices.view']);
    const title = `Invoice ${inv.number} is overdue`;
    const body = `${inv.client.name} · ${formatAmount(inv.balanceDue, inv.currency)} was due ${dateOnly(inv.dueDate)}`;
    return recipients.map((recipient) => ({ recipient, type: 'invoice.overdue', title, body, link: `/finance/invoices/${inv.id}`, data: { invoiceId: inv.id } }));
  }

  private async memberJoined(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const membershipId = str(e.data, 'membershipId', 'memberId', 'id');
    const userId = str(e.data, 'userId');
    const joined = isUuid(membershipId)
      ? await tx.membership.findFirst({ where: { id: membershipId, tenantId: e.tenantId }, include: { ...userSelect, role: { select: { name: true } } } })
      : isUuid(userId)
        ? await tx.membership.findFirst({ where: { userId, tenantId: e.tenantId }, include: { ...userSelect, role: { select: { name: true } } } })
        : null;
    if (!joined) return [];
    const recipients = await this.withPermission(tx, e.tenantId, ['employees.invite']);
    return recipients
      .filter((r) => r.id !== joined.id && r.id !== actor?.id)
      .map((recipient) => ({
        recipient,
        type: 'member.joined',
        title: `${name(joined.user)} joined the team`,
        body: `${joined.role.name} · ${joined.user.email}`,
        link: `/people/employees/${joined.id}`,
        data: { membershipId: joined.id },
      }));
  }

  private async integrationError(tx: Tx, e: DomainEventEnvelope): Promise<Draft[]> {
    const id = str(e.data, 'connectionId', 'integrationId', 'id');
    const conn = isUuid(id)
      ? await tx.integrationConnection.findFirst({ where: { id, tenantId: e.tenantId }, select: { id: true, provider: true, displayName: true, lastError: true } })
      : null;
    const label = conn?.displayName || conn?.provider || str(e.data, 'provider', 'name') || 'An integration';
    const error = str(e.data, 'error', 'message', 'lastError') ?? conn?.lastError ?? 'The connection reported an error.';
    const recipients = await this.withPermission(tx, e.tenantId, ['integrations.manage']);
    return recipients.map((recipient) => ({
      recipient,
      type: 'integration.error',
      title: `${label} integration needs attention`,
      body: error,
      link: '/integrations/connected',
      data: { connectionId: conn?.id ?? null, provider: conn?.provider ?? str(e.data, 'provider') },
    }));
  }

  private loadIdea(tx: Tx, tenantId: string, data: Record<string, unknown>) {
    const id = str(data, 'ideaId', 'id');
    if (!isUuid(id)) return Promise.resolve(null);
    return tx.idea.findFirst({ where: { id, tenantId }, select: { id: true, title: true, authorId: true } });
  }

  /** Everyone who can see ideas (the directors, by default) hears about a new one. */
  private async ideaCreated(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const idea = await this.loadIdea(tx, e.tenantId, e.data);
    if (!idea) return [];
    const recipients = await this.withPermission(tx, e.tenantId, ['ideas.view']);
    const group = str(e.data, 'group');
    return recipients
      .filter((r) => r.id !== actor?.id)
      .map((recipient) => ({
        recipient,
        type: 'idea.created',
        title: `${actor?.name ?? 'Someone'} shared a new idea: ${idea.title}`,
        body: str(e.data, 'description') ?? (group ? `In ${group}` : null),
        link: `/ideas/${idea.id}`,
        data: { ideaId: idea.id },
      }));
  }

  /** The idea's author and everyone who has taken part in its discussion (who can still see ideas). */
  private async ideaCommented(tx: Tx, e: DomainEventEnvelope, actor: Actor | null): Promise<Draft[]> {
    const idea = await this.loadIdea(tx, e.tenantId, e.data);
    if (!idea) return [];
    const actorId = actor?.id ?? str(e.data, 'actorMembershipId');
    const participants = await tx.ideaComment.findMany({
      where: { tenantId: e.tenantId, ideaId: idea.id, authorId: { not: null } },
      select: { authorId: true },
      distinct: ['authorId'],
    });
    const ids = [...new Set([idea.authorId, ...participants.map((p) => p.authorId)])].filter((id): id is string => !!id && id !== actorId);
    if (!ids.length) return [];
    const recipients = await this.withPermission(tx, e.tenantId, ['ideas.view'], { id: { in: ids } });
    const who = actor?.name ?? 'Someone';
    const kind = str(e.data, 'kind') ?? 'comment';
    const quote = str(e.data, 'quote');
    const quoted = quote ? `“${truncate(quote.replace(/\s+/g, ' '), 60)}”` : null;
    const title =
      kind === 'text' && quoted
        ? `${who} commented on ${quoted} in ${idea.title}`
        : kind === 'reply'
          ? `${who} replied${quoted ? ` about ${quoted}` : ''} in ${idea.title}`
          : `${who} commented on ${idea.title}`;
    const commentId = str(e.data, 'commentId');
    const threadId = str(e.data, 'threadId');
    const target = kind === 'comment' ? (isUuid(commentId) ? `?comment=${commentId}` : '') : isUuid(threadId) ? `?thread=${threadId}` : '';
    const comment = str(e.data, 'comment');
    return recipients.map((recipient) => ({
      recipient,
      type: 'idea.commented',
      title,
      body: comment ? truncate(comment, 200) : null,
      link: `/ideas/${idea.id}${target}`,
      data: { ideaId: idea.id, commentId, threadId, kind },
    }));
  }
}
