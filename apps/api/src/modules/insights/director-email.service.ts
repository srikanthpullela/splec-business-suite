import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { DomainEventEnvelope, DomainEventType } from '@splec/shared';
import { enumLabel } from '@splec/shared';
import { loadEnv } from '../../core/config/env';
import { Db } from '../../core/db/db.service';
import { EventBus } from '../../core/events/event-bus';
import { MailService, type MailMessage } from '../../core/mail/mail.service';

type Alert = { permission: string; projectAccess?: boolean; route: string; id?: string };
const ALERTS: Partial<Record<DomainEventType, Alert>> = {
  'task.created': { permission: 'tasks.view_all', projectAccess: true, route: '/tasks?task=', id: 'taskId' },
  'task.updated': { permission: 'tasks.view_all', projectAccess: true, route: '/tasks?task=', id: 'taskId' },
  'task.commented': { permission: 'tasks.view_all', projectAccess: true, route: '/tasks?task=', id: 'taskId' },
  'project.created': { permission: 'projects.view_all', route: '/projects/', id: 'projectId' },
  'project.updated': { permission: 'projects.view_all', route: '/projects/', id: 'projectId' },
  'expense.created': { permission: 'expenses.view', route: '/finance/expenses' },
  'expense.updated': { permission: 'expenses.view', route: '/finance/expenses' },
  'expense.approved': { permission: 'expenses.view', route: '/finance/expenses' },
  'expense.rejected': { permission: 'expenses.view', route: '/finance/expenses' },
  'expense.paid': { permission: 'expenses.view', route: '/finance/expenses' },
  'invoice.created': { permission: 'invoices.view', route: '/finance/invoices/', id: 'invoiceId' },
  'invoice.issued': { permission: 'invoices.view', route: '/finance/invoices/', id: 'invoiceId' },
  'invoice.overdue': { permission: 'invoices.view', route: '/finance/invoices/', id: 'invoiceId' },
  'invoice.cancelled': { permission: 'invoices.view', route: '/finance/invoices/', id: 'invoiceId' },
  'payment.received': { permission: 'payments.view', route: '/finance/payments' },
  'payment.refunded': { permission: 'payments.view', route: '/finance/payments' },
  'lead.created': { permission: 'leads.view', route: '/crm/leads/', id: 'leadId' },
  'lead.stage_changed': { permission: 'leads.view', route: '/crm/leads/', id: 'leadId' },
  'lead.converted': { permission: 'leads.view', route: '/crm/leads/', id: 'leadId' },
  'client.created': { permission: 'clients.view', route: '/crm/clients/', id: 'clientId' },
  'quotation.created': { permission: 'quotations.view', route: '/finance/quotations/', id: 'quotationId' },
  'quotation.sent': { permission: 'quotations.view', route: '/finance/quotations/', id: 'quotationId' },
  'quotation.accepted': { permission: 'quotations.view', route: '/finance/quotations/', id: 'quotationId' },
  'quotation.rejected': { permission: 'quotations.view', route: '/finance/quotations/', id: 'quotationId' },
  'quotation.converted': { permission: 'quotations.view', route: '/finance/quotations/', id: 'quotationId' },
  'sprint.started': { permission: 'projects.view_all', route: '/sprints/', id: 'sprintId' },
  'sprint.completed': { permission: 'projects.view_all', route: '/sprints/', id: 'sprintId' },
  'release.released': { permission: 'projects.view_all', route: '/releases/', id: 'releaseId' },
  'milestone.completed': { permission: 'projects.view_all', route: '/projects' },
  'member.joined': { permission: 'employees.view', route: '/people/employees' },
  'member.removed': { permission: 'employees.view', route: '/people/employees' },
  'member.invited': { permission: 'employees.view', route: '/people/employees' },
  'idea.created': { permission: 'ideas.view', route: '/ideas/', id: 'ideaId' },
  'idea.commented': { permission: 'ideas.view', route: '/ideas/', id: 'ideaId' },
};

const DETAILS = ['key', 'title', 'name', 'code', 'description', 'status', 'priority', 'category', 'amount', 'total', 'balanceDue', 'currency', 'invoiceNumber', 'dueDate', 'group', 'quote', 'comment'] as const;
const OPEN = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'CODE_REVIEW', 'TESTING', 'BLOCKED'] as const;
const DAY = 86_400_000;

/** Most recent Monday 09:00 Asia/Kolkata, which has a fixed UTC+05:30 offset. */
export function latestDigestDue(now: Date): Date {
  const india = new Date(now.getTime() + 330 * 60_000);
  const monday = new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate(), 3, 30));
  monday.setUTCDate(monday.getUTCDate() - ((india.getUTCDay() + 6) % 7));
  if (monday > now) monday.setUTCDate(monday.getUTCDate() - 7);
  return monday;
}

@Injectable()
export class DirectorEmail implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('DirectorEmail');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly db: Db, private readonly bus: EventBus, private readonly mail: MailService) {}

  onModuleInit() {
    for (const type of Object.keys(ALERTS) as DomainEventType[]) {
      this.bus.subscribe(type, `insights.director-email.${type}`, (event) => this.handle(event));
    }
  }

  onApplicationBootstrap() {
    if (loadEnv().OUTBOX_POLL_MS <= 0) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.sendWeekly(new Date());
    } catch (error) {
      this.logger.error(`Weekly director email failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private recipients(tenantId: string) {
    return this.db.tenant((tx) => tx.membership.findMany({
      where: { tenantId, status: 'ACTIVE', role: { key: { in: ['owner', 'admin'] } }, user: { status: 'ACTIVE' } },
      select: { id: true, isOwner: true, role: { select: { key: true, permissions: true } }, user: { select: { email: true, secondaryEmail: true, firstName: true } } },
    }), { tenantId });
  }

  private can(member: Awaited<ReturnType<DirectorEmail['recipients']>>[number], permission: string) {
    return member.isOwner || member.role.key === 'owner' || member.role.permissions.includes(permission);
  }

  /** Claims an individual delivery, so an outbox retry does not re-send successful recipients. */
  private async deliver(tenantId: string, id: string, message: MailMessage): Promise<void> {
    const claimed = await this.db.tenant(async (tx) => {
      await tx.directorEmailDelivery.upsert({ where: { id }, create: { id, tenantId }, update: {} });
      return tx.directorEmailDelivery.updateMany({
        where: { id, tenantId, sentAt: null, availableAt: { lte: new Date() } },
        data: { availableAt: new Date(Date.now() + 5 * 60_000) },
      });
    }, { tenantId });
    if (!claimed.count) {
      const delivery = await this.db.tenant((tx) => tx.directorEmailDelivery.findFirst({ where: { id, tenantId }, select: { sentAt: true } }), { tenantId });
      if (!delivery?.sentAt) throw new Error('Director email delivery is already being processed');
      return;
    }
    try {
      await this.mail.sendRequired(message);
      await this.db.tenant((tx) => tx.directorEmailDelivery.update({ where: { id }, data: { sentAt: new Date() } }), { tenantId });
    } catch (error) {
      await this.db.tenant((tx) => tx.directorEmailDelivery.updateMany({ where: { id, tenantId, sentAt: null }, data: { availableAt: new Date() } }), { tenantId });
      throw error;
    }
  }

  async handle(event: DomainEventEnvelope): Promise<void> {
    const alert = ALERTS[event.type];
    if (!alert) return;
    if (!this.mail.enabled) {
      if (process.env.NODE_ENV !== 'test') this.logger.warn(`Director email for ${event.type} was not sent: SMTP is not configured`);
      return;
    }
    const members = await this.recipients(event.tenantId);
    const title = enumLabel(event.type.replace('.', '_'));
    const details = DETAILS.flatMap((key) => {
      const value = event.data[key];
      return typeof value === 'string' || typeof value === 'number' ? [`${enumLabel(key)}: ${String(value).slice(0, 300)}`] : [];
    });
    const changed = event.data.changes;
    if (Array.isArray(event.data.changedFields)) {
      const fields = event.data.changedFields.filter((field): field is string => typeof field === 'string');
      if (fields.length) details.push(`Changed: ${fields.map(enumLabel).join(', ')}`);
    }
    if (changed && typeof changed === 'object' && !Array.isArray(changed)) {
      const entries = Object.entries(changed).map(([field, value]) => {
        if (value && typeof value === 'object' && 'from' in value && 'to' in value) {
          const change = value as { from: unknown; to: unknown };
          if ((typeof change.from === 'string' || change.from === null) && (typeof change.to === 'string' || change.to === null)) {
            return `${enumLabel(field)}: ${String(change.from ?? 'Not set').slice(0, 100)} → ${String(change.to ?? 'Not set').slice(0, 100)}`;
          }
        }
        return `${enumLabel(field)}: updated`;
      });
      details.push(`Changes:\n${entries.join('\n')}`);
    }
    const entityId = alert.id ? event.data[alert.id] : undefined;
    const path = `${alert.route}${typeof entityId === 'string' ? encodeURIComponent(entityId) : ''}`;
    const errors: string[] = [];
    for (const member of members) {
      if (!this.can(member, alert.permission) || (alert.projectAccess && !this.can(member, 'projects.view_all'))) continue;
      try {
        await this.deliver(event.tenantId, `event:${event.id}:${member.id}`, {
          to: member.user.secondaryEmail || member.user.email,
          subject: `Elqyra update: ${title}`,
          text: [`Hi ${member.user.firstName},`, title, ...details].join('\n\n'),
          action: { label: 'View update', url: `${loadEnv().APP_URL.replace(/\/$/, '')}${path}` },
        });
      } catch (error) {
        errors.push(`${member.id}: ${(error as Error).message}`);
      }
    }
    if (errors.length) throw new Error(`Director email failed for ${errors.join('; ')}`);
  }

  async sendWeekly(now: Date): Promise<void> {
    if (!this.mail.enabled) return;
    const due = latestDigestDue(now);
    const profiles = await this.db.system('director email: find enabled companies', (tx) => tx.companyProfile.findMany({
      where: { weeklyDirectorEmailEnabledAt: { lte: due }, tenant: { deletedAt: null } },
      select: { tenantId: true, displayName: true },
    }));
    for (const profile of profiles) {
      try {
        await this.sendCompanyDigest(profile, due, now);
      } catch (error) {
        this.logger.error(`Weekly director email failed for company ${profile.tenantId}: ${(error as Error).message}`);
      }
    }
  }

  private async sendCompanyDigest(profile: { tenantId: string; displayName: string }, due: Date, now: Date) {
    const { tenantId } = profile;
    const members = await this.recipients(tenantId);
    const todayString = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    const today = new Date(`${todayString}T00:00:00Z`);
    const weekStart = new Date(due.getTime() - 7 * DAY);
    for (const member of members) {
      const canTasks = this.can(member, 'tasks.view_all') && this.can(member, 'projects.view_all');
      const canProjects = this.can(member, 'projects.view_all');
      const canExpenses = this.can(member, 'expenses.view');
      const canInvoices = this.can(member, 'invoices.view');
      const permittedTypes = (Object.entries(ALERTS) as [DomainEventType, Alert][])
        .filter(([, alert]) => this.can(member, alert.permission) && (!alert.projectAccess || canProjects))
        .map(([type]) => type);
      const content = await this.db.tenant(async (tx) => {
        const enabled = await tx.companyProfile.findFirst({ where: { tenantId, weeklyDirectorEmailEnabledAt: { lte: due } }, select: { tenantId: true } });
        if (!enabled) return null;
        const open = { tenantId, deletedAt: null, project: { deletedAt: null }, status: { in: [...OPEN] } };
        const [openCount, overdue, dueSoon, stale, completed, projects, newProjects, expenses, overdueInvoices, activity] = await Promise.all([
          canTasks ? tx.task.count({ where: open }) : 0,
          canTasks ? tx.task.findMany({ where: { ...open, dueDate: { lt: today } }, include: { project: { select: { code: true } } }, orderBy: { dueDate: 'asc' }, take: 10 }) : [],
          canTasks ? tx.task.findMany({ where: { ...open, dueDate: { gte: today, lte: new Date(today.getTime() + 7 * DAY) } }, include: { project: { select: { code: true } } }, orderBy: { dueDate: 'asc' }, take: 10 }) : [],
          canTasks ? tx.task.findMany({ where: { ...open, createdAt: { lte: new Date(now.getTime() - 7 * DAY) }, activities: { none: { type: 'STATUS_CHANGED', createdAt: { gt: new Date(now.getTime() - 7 * DAY) } } } }, include: { project: { select: { code: true } } }, orderBy: { createdAt: 'asc' }, take: 10 }) : [],
          canTasks ? tx.task.count({ where: { tenantId, deletedAt: null, project: { deletedAt: null }, completedAt: { gte: weekStart, lt: due } } }) : 0,
          canProjects ? tx.project.count({ where: { tenantId, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } } }) : 0,
          canProjects ? tx.project.count({ where: { tenantId, deletedAt: null, createdAt: { gte: weekStart, lt: due } } }) : 0,
          canExpenses ? tx.expense.groupBy({ by: ['currency'], where: { tenantId, createdAt: { gte: weekStart, lt: due } }, _sum: { amount: true }, _count: { _all: true } }) : [],
          canInvoices ? tx.invoice.count({ where: { tenantId, status: { in: ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] }, dueDate: { lt: today } } }) : 0,
          tx.outboxEvent.findMany({ where: { tenantId, type: { in: permittedTypes }, createdAt: { gte: weekStart, lt: due } }, orderBy: { createdAt: 'desc' }, take: 20, select: { type: true, payload: true } }),
        ]);
        const taskLines = (tasks: typeof overdue) => tasks.length
          ? tasks.map((task) => `• ${task.project.code}-${task.number}: ${task.title} — ${enumLabel(task.status)}${task.dueDate ? ` (due ${task.dueDate.toISOString().slice(0, 10)})` : ''}\n${loadEnv().APP_URL.replace(/\/$/, '')}/tasks?task=${task.id}`).join('\n')
          : 'None';
        const expenseCount = expenses.reduce((sum, expense) => sum + expense._count._all, 0);
        const activityLines = activity.map((event) => {
          const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) ? event.payload : {};
          const label = ['key', 'title', 'name', 'description', 'invoiceNumber'].map((key) => payload[key]).find((value) => typeof value === 'string');
          return `• ${enumLabel(event.type.replace('.', '_'))}${label ? `: ${String(label).slice(0, 100)}` : ''}`;
        });
        return [
          `Hi ${member.user.firstName},`,
          `Your weekly overview for ${profile.displayName} (week ending ${due.toISOString().slice(0, 10)}).`,
          ...(canProjects ? [`Projects: ${projects} active or planned; ${newProjects} created last week.`] : []),
          ...(canTasks ? [`Tasks: ${openCount} open; ${completed} completed last week.`, `Overdue tasks (up to 10):\n${taskLines(overdue)}`, `Due in the next 7 days (up to 10):\n${taskLines(dueSoon)}`, `No status movement for 7 days (up to 10):\n${taskLines(stale)}`] : []),
          ...(canInvoices ? [`Overdue invoices: ${overdueInvoices}.`] : []),
          ...(canExpenses ? [`Expenses added last week: ${expenseCount}${expenses.length ? ` (${expenses.map((expense) => `${expense.currency} ${expense._sum.amount?.toFixed(2) ?? '0.00'}`).join(', ')})` : ''}.`] : []),
          `Last week's activity (up to 20):\n${activityLines.length ? activityLines.join('\n') : 'No activity'}`,
        ].join('\n\n');
      }, { tenantId });
      if (!content) return;
      await this.deliver(tenantId, `weekly:${due.toISOString().slice(0, 10)}:${member.id}`, {
        to: member.user.secondaryEmail || member.user.email,
        subject: `Elqyra weekly overview: ${profile.displayName}`,
        text: content,
        action: { label: 'Open dashboard', url: `${loadEnv().APP_URL.replace(/\/$/, '')}/dashboard` },
      });
    }
  }
}
