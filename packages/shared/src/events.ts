/**
 * Domain events published through the transactional outbox. Consumed by internal automation
 * (notifications, audit, webhooks) and — later — external integrations.
 */
export const DOMAIN_EVENTS = [
  'tenant.created',
  'member.invited',
  'member.joined',
  'member.removed',
  'lead.created',
  'lead.stage_changed',
  'lead.converted',
  'client.created',
  'project.created',
  'project.updated',
  'project.status_changed',
  'project.completed',
  'milestone.completed',
  'task.created',
  'task.updated',
  'task.assigned',
  'task.status_changed',
  'task.completed',
  'task.commented',
  'invoice.created',
  'invoice.issued',
  'invoice.overdue',
  'invoice.cancelled',
  'payment.received',
  'payment.failed',
  'payment.refunded',
  'expense.created',
  'expense.updated',
  'expense.approved',
  'expense.rejected',
  'expense.paid',
  'quotation.created',
  'quotation.sent',
  'quotation.accepted',
  'quotation.rejected',
  'quotation.converted',
  'timesheet.submitted',
  'timesheet.approved',
  'timesheet.rejected',
  'sprint.started',
  'sprint.completed',
  'release.released',
  'portal.support_requested',
  'portal.comment_added',
  'idea.created',
  'idea.commented',
  'integration.connected',
  'integration.error',
  'integration.disconnected',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENTS)[number];

export interface DomainEventEnvelope<T = Record<string, unknown>> {
  id: string;
  type: DomainEventType;
  tenantId: string;
  occurredAt: string;
  actorUserId?: string | null;
  data: T;
}
