import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { enumLabel, type DomainEventEnvelope } from '@splec/shared';
import { dateOnly, money } from '../../common/serialize';
import { loadEnv } from '../../core/config/env';
import { Db } from '../../core/db/db.service';
import { EventBus } from '../../core/events/event-bus';
import { MailService } from '../../core/mail/mail.service';

const FIELD_LABELS: Record<string, string> = {
  status: 'Status',
  assignee: 'Assignee',
  sprint: 'Sprint',
  title: 'Title',
  description: 'Description',
  type: 'Type',
  priority: 'Priority',
  severity: 'Severity',
  reporter: 'Reporter',
  parent: 'Parent',
  epic: 'Epic',
  milestone: 'Milestone',
  startDate: 'Start date',
  dueDate: 'Due date',
  estimateHours: 'Estimate (hours)',
  actualHours: 'Actual (hours)',
  storyPoints: 'Story points',
  labels: 'Labels',
  reproSteps: 'Steps to reproduce',
  environment: 'Environment',
};
/** Fields whose stored values are enum codes (`IN_PROGRESS`) that read better as labels. */
const ENUM_FIELDS = new Set(['status', 'type', 'priority', 'severity']);
const MAX_VALUE_LENGTH = 200;

/** `enumLabel`, with the board's wording for the one status it gets wrong (`TODO` is shown as "To do"). */
function enumText(value: string): string {
  return value === 'TODO' ? 'To do' : enumLabel(value);
}

function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not set';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
  const text = typeof value === 'string' && ENUM_FIELDS.has(field) ? enumText(value) : String(value);
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH - 1)}…` : text;
}

/** One readable line per field of a `task.updated` payload (`{ field: { from, to } | { changed: true } }`). */
function describeChanges(changes: unknown): string[] {
  if (!changes || typeof changes !== 'object') return [];
  return Object.entries(changes).map(([field, change]) => {
    const label = FIELD_LABELS[field] ?? enumLabel(field);
    const { from, to, changed } = (change ?? {}) as { from?: unknown; to?: unknown; changed?: unknown };
    return changed ? `${label}: updated` : `${label}: ${formatValue(field, from)} → ${formatValue(field, to)}`;
  });
}

/** Inclusive length of a sprint, e.g. 2030-01-01 to 2030-01-14 is 14 days. */
function sprintDuration(start: Date | null, end: Date | null): string | null {
  if (!start || !end) return null;
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  return days > 0 ? `${days} ${days === 1 ? 'day' : 'days'}` : null;
}

/**
 * Emails a ticket's details (and its sprint's dates) to the secondary, personal address of the person
 * responsible for it, whenever the ticket is created or updated: its assignee, or its reporter while
 * nobody is assigned. Listens to `task.created` and `task.updated` only. `task.assigned` and
 * `task.status_changed` are published alongside those, so using them as well would send the same change twice.
 *
 * Outbox delivery is at-least-once and a failed send is retried, so `OutboxEvent.taskEmailSentAt` is
 * recorded after SMTP accepts the message and makes every event send at most one email.
 */
@Injectable()
export class SprintTaskEmail implements OnModuleInit {
  private readonly logger = new Logger('SprintTaskEmail');

  constructor(private readonly db: Db, private readonly bus: EventBus, private readonly mail: MailService) {}

  onModuleInit() {
    this.bus.subscribe('task.created', 'insights.sprint-task-email', (event) => this.handle(event));
    this.bus.subscribe('task.updated', 'insights.sprint-task-email', (event) => this.handle(event));
  }

  async handle(event: DomainEventEnvelope): Promise<void> {
    const { taskId, assigneeMembershipId, reporterMembershipId } = event.data;
    const assigneeId = typeof assigneeMembershipId === 'string' ? assigneeMembershipId : null;
    const recipientId = assigneeId ?? (typeof reporterMembershipId === 'string' ? reporterMembershipId : null);
    if (typeof taskId !== 'string' || !recipientId) {
      this.logger.log(`Skipped ticket email for event ${event.id} (${event.type}): no assignee or reporter`);
      return;
    }

    const data = await this.db.tenant(async (tx) => {
      const outbox = await tx.outboxEvent.findFirst({ where: { id: event.id, tenantId: event.tenantId }, select: { taskEmailSentAt: true } });
      if (!outbox) return { reason: 'outbox event not found' } as const;
      if (outbox.taskEmailSentAt) return { reason: 'already sent' } as const;
      const [task, member] = await Promise.all([
        tx.task.findFirst({
          where: { id: taskId, tenantId: event.tenantId, assigneeId, deletedAt: null, project: { deletedAt: null } },
          include: {
            project: { select: { name: true, code: true } },
            sprint: { select: { name: true, goal: true, startDate: true, endDate: true } },
            assignee: { select: { user: { select: { firstName: true, lastName: true } } } },
          },
        }),
        tx.membership.findFirst({
          where: { id: recipientId, tenantId: event.tenantId, status: 'ACTIVE', role: { key: { not: 'client' } }, user: { status: 'ACTIVE' } },
          select: { user: { select: { firstName: true, secondaryEmail: true } } },
        }),
      ]);
      // A later change to the assignee sends its own email, so a stale event is dropped rather than misdirected.
      if (!task) return { reason: 'task deleted or reassigned' } as const;
      if (!member) return { reason: 'recipient is inactive or is a client' } as const;
      if (!member.user.secondaryEmail) return { reason: 'recipient has no secondary email' } as const;
      return { task, firstName: member.user.firstName, secondaryEmail: member.user.secondaryEmail };
    }, { tenantId: event.tenantId });

    if ('reason' in data) {
      this.logger.log(`Skipped ticket email for event ${event.id} (${event.type}): ${data.reason}`);
      return;
    }
    const { task, firstName, secondaryEmail } = data;
    const { sprint } = task;
    const created = event.type === 'task.created';
    const key = `${task.project.code}-${task.number}`;
    const changes = created ? [] : describeChanges(event.data.changes);
    const assignee = task.assignee ? `${task.assignee.user.firstName} ${task.assignee.user.lastName}`.trim() : 'Unassigned';
    const duration = sprint && sprintDuration(sprint.startDate, sprint.endDate);

    let intro: string;
    if (created) intro = assigneeId ? 'A new ticket has been assigned to you.' : 'A new ticket was created with you as the reporter. It is not assigned to anyone yet.';
    else intro = assigneeId ? 'A ticket assigned to you has been updated.' : 'A ticket you reported has been updated. It is not assigned to anyone yet.';

    await this.mail.sendRequired({
      to: secondaryEmail,
      subject: `${created ? (sprint ? 'New sprint ticket' : 'New ticket') : 'Ticket updated'}: ${key} — ${task.title}`,
      text: [
        `Hi ${firstName},`,
        intro,
        ...(changes.length ? [`What changed:\n${changes.map((line) => `• ${line}`).join('\n')}`] : []),
        `Ticket: ${key} — ${task.title}\nProject: ${task.project.name}\nType: ${enumText(task.type)}\nStatus: ${enumText(task.status)}\nPriority: ${enumText(task.priority)}\nAssignee: ${assignee}\nDue date: ${dateOnly(task.dueDate) ?? 'Not set'}\nEstimate: ${task.estimateHours === null ? 'Not set' : `${money(task.estimateHours)} hours`}`,
        ...(sprint
          ? [`Sprint: ${sprint.name}\nStart: ${dateOnly(sprint.startDate) ?? 'Not set'}\nEnd: ${dateOnly(sprint.endDate) ?? 'Not set'}${duration ? `\nDuration: ${duration}` : ''}${sprint.goal ? `\nGoal: ${sprint.goal}` : ''}`]
          : []),
        ...(task.description ? [`Description:\n${task.description}`] : []),
      ].join('\n\n'),
      action: { label: 'View ticket', url: `${loadEnv().APP_URL.replace(/\/$/, '')}/tasks?task=${task.id}` },
      taskStatus: { status: task.status, label: enumText(task.status) },
    });
    await this.db.tenant(
      (tx) => tx.outboxEvent.update({ where: { id: event.id }, data: { taskEmailSentAt: new Date() } }),
      { tenantId: event.tenantId },
    );
    this.logger.log(`SMTP accepted ticket email for event ${event.id} (${event.type} ${key})`);
  }
}
