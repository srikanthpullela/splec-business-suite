import { Injectable, OnModuleInit } from '@nestjs/common';
import type { DomainEventEnvelope } from '@splec/shared';
import { dateOnly, money } from '../../common/serialize';
import { loadEnv } from '../../core/config/env';
import { Db } from '../../core/db/db.service';
import { EventBus } from '../../core/events/event-bus';
import { MailService } from '../../core/mail/mail.service';

@Injectable()
export class SprintTaskEmail implements OnModuleInit {
  constructor(private readonly db: Db, private readonly bus: EventBus, private readonly mail: MailService) {}

  onModuleInit() {
    this.bus.subscribe('task.created', 'insights.sprint-task-email', (event) => this.handle(event));
  }

  async handle(event: DomainEventEnvelope): Promise<void> {
    const { taskId, sprintId, assigneeMembershipId } = event.data;
    if (typeof taskId !== 'string' || typeof sprintId !== 'string' || typeof assigneeMembershipId !== 'string') return;

    const data = await this.db.tenant(async (tx) => {
      const outbox = await tx.outboxEvent.findFirst({ where: { id: event.id, tenantId: event.tenantId }, select: { taskEmailSentAt: true } });
      if (!outbox || outbox.taskEmailSentAt) return null;
      const [task, sprint, member] = await Promise.all([
        tx.task.findFirst({
          where: { id: taskId, tenantId: event.tenantId, sprintId, assigneeId: assigneeMembershipId, deletedAt: null, project: { deletedAt: null } },
          include: { project: { select: { name: true, code: true } } },
        }),
        tx.sprint.findFirst({ where: { id: sprintId, tenantId: event.tenantId } }),
        tx.membership.findFirst({
          where: { id: assigneeMembershipId, tenantId: event.tenantId, status: 'ACTIVE', role: { key: { not: 'client' } }, user: { status: 'ACTIVE' } },
          select: { user: { select: { firstName: true, secondaryEmail: true } } },
        }),
      ]);
      if (!task || !sprint || task.projectId !== sprint.projectId || !member?.user.secondaryEmail) return null;
      return { task, sprint, firstName: member.user.firstName, secondaryEmail: member.user.secondaryEmail };
    }, { tenantId: event.tenantId });

    if (!data) return;
    const { task, sprint, firstName, secondaryEmail } = data;
    const key = `${task.project.code}-${task.number}`;
    const start = dateOnly(sprint.startDate) ?? 'Not set';
    const end = dateOnly(sprint.endDate) ?? 'Not set';
    await this.mail.sendRequired({
      to: secondaryEmail,
      subject: `New sprint ticket: ${key} — ${task.title}`,
      text: [
        `Hi ${firstName},`,
        `A new ticket has been assigned to you.`,
        `Ticket: ${key} — ${task.title}\nProject: ${task.project.name}\nType: ${task.type}\nStatus: ${task.status}\nPriority: ${task.priority}\nDue date: ${dateOnly(task.dueDate) ?? 'Not set'}\nEstimate: ${task.estimateHours === null ? 'Not set' : `${money(task.estimateHours)} hours`}`,
        `Sprint: ${sprint.name}\nStart: ${start}\nEnd: ${end}${sprint.goal ? `\nGoal: ${sprint.goal}` : ''}`,
        ...(task.description ? [`Description:\n${task.description}`] : []),
      ].join('\n\n'),
      action: { label: 'View ticket', url: `${loadEnv().APP_URL.replace(/\/$/, '')}/tasks?task=${task.id}` },
    });
    await this.db.tenant(
      (tx) => tx.outboxEvent.update({ where: { id: event.id }, data: { taskEmailSentAt: new Date() } }),
      { tenantId: event.tenantId },
    );
  }
}
