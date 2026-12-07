import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ACTIVE_PROJECT_STATUSES,
  EXPORT_NOTE,
  toPortalProjectStatus,
  toPortalTaskStatus,
  type ClientQuotationDetailDto,
  type ClientQuotationSummaryDto,
  type CreateSupportRequest,
  type Paginated,
  type PartySnapshot,
  type PortalActivityDto,
  type PortalActivityQuery,
  type PortalCommentDto,
  type PortalInvoiceDetailDto,
  type PortalInvoiceDto,
  type PortalInvoiceListQuery,
  type PortalMeDto,
  type PortalMilestoneDto,
  type PortalMilestoneRef,
  type PortalPageQuery,
  type PortalPayLinkDto,
  type PortalPaymentDto,
  type PortalProjectDetailDto,
  type PortalProjectDto,
  type PortalProjectStatus,
  type PortalQuoteResponse,
  type PortalSupportListQuery,
  type PortalSupportRequestDto,
  type PortalTaskDetailDto,
  type PortalTaskDto,
} from '@splec/shared';
import { pageArgs, paginated } from '../../common/pagination';
import { dateOnly, money } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { todayUtc } from '../delivery/delivery-access';
import { buyerParty, dbDate, isInvoiceOverdue, sellerParty, toInvoiceItemDto, todayIso } from '../finance/finance.utils';
import type { PdfFile } from '../quotes/pdf/pdf.service';
import { notSupersededWhere } from '../quotes/quotes.mappers';
import { PortalIntegrations } from './portal-integrations.service';
import { PortalNotifier } from './portal-notifier.service';
import {
  authorKind,
  authorName,
  authorSelect,
  excerpt,
  isTaskStatus,
  portalTaskLink,
  resolvePortalScope,
  safeBrandColor,
  unpaidInvoiceWhere,
  visibleInvoiceWhere,
  visibleProjectWhere,
  visibleTaskWhere,
  type PortalScope,
} from './portal.scope';

const POSITION_STEP = 1024;
const ACTIVITY_SEEN_EVERY_MS = 5 * 60_000;

const projectSelect = {
  id: true,
  code: true,
  name: true,
  status: true,
  startDate: true,
  dueDate: true,
  completedAt: true,
  updatedAt: true,
  manager: { select: { user: { select: { firstName: true } } } },
} satisfies Prisma.ProjectSelect;
type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectSelect }>;

const taskSelect = {
  id: true,
  number: true,
  title: true,
  type: true,
  status: true,
  priority: true,
  projectId: true,
  milestoneId: true,
  dueDate: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  project: { select: { code: true, name: true } },
  assignee: { select: { user: { select: { firstName: true } } } },
} satisfies Prisma.TaskSelect;
type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

const commentSelect = {
  id: true,
  body: true,
  authorId: true,
  createdAt: true,
  editedAt: true,
  author: { select: authorSelect },
} satisfies Prisma.TaskCommentSelect;
type CommentRow = Prisma.TaskCommentGetPayload<{ select: typeof commentSelect }>;

const paymentSelect = {
  id: true,
  receiptNumber: true,
  receivedAt: true,
  amount: true,
  currency: true,
  method: true,
  status: true,
  reference: true,
  invoice: { select: { id: true, number: true } },
} satisfies Prisma.PaymentSelect;
type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

const invoiceListSelect = {
  id: true,
  number: true,
  status: true,
  issueDate: true,
  dueDate: true,
  currency: true,
  total: true,
  amountPaid: true,
  balanceDue: true,
  project: { select: { id: true, code: true, name: true } },
} satisfies Prisma.InvoiceSelect;
type InvoiceListRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceListSelect }>;

const PROJECT_ORDER: Record<PortalProjectStatus, number> = { IN_PROGRESS: 0, PLANNING: 1, ON_HOLD: 2, COMPLETED: 3, CANCELLED: 4 };
const OPEN_INVOICE = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'];

interface ProjectMetrics {
  progress: number;
  deliverables: { total: number; done: number };
  milestones: { total: number; completed: number };
  next: PortalMilestoneRef | null;
}

const key = (t: { number: number; project: { code: string } }) => `${t.project.code}-${t.number}`;

function toPortalTask(t: TaskRow, commentCount: number): PortalTaskDto {
  return {
    id: t.id,
    key: key(t),
    title: t.title,
    type: t.type,
    status: toPortalTaskStatus(t.status),
    projectId: t.projectId,
    projectName: t.project.name,
    milestoneId: t.milestoneId,
    dueDate: dateOnly(t.dueDate),
    completedAt: t.completedAt?.toISOString() ?? null,
    assigneeName: t.assignee?.user.firstName.trim() || null,
    commentCount,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

function toComment(c: CommentRow, me: string): PortalCommentDto {
  return {
    id: c.id,
    body: c.body,
    author: c.author ? { name: authorName(c.author), kind: authorKind(c.author) } : null,
    isMine: c.authorId === me,
    createdAt: c.createdAt.toISOString(),
    editedAt: c.editedAt?.toISOString() ?? null,
  };
}

function toPayment(p: PaymentRow): PortalPaymentDto {
  return {
    id: p.id,
    receiptNumber: p.receiptNumber,
    receivedAt: p.receivedAt.toISOString(),
    amount: money(p.amount)!,
    currency: p.currency,
    method: p.method,
    status: p.status,
    reference: p.reference,
    invoice: p.invoice,
  };
}

function toInvoice(inv: InvoiceListRow, today: string): PortalInvoiceDto {
  return {
    id: inv.id,
    number: inv.number,
    status: inv.status,
    isOverdue: isInvoiceOverdue(inv, today),
    issueDate: dateOnly(inv.issueDate)!,
    dueDate: dateOnly(inv.dueDate)!,
    currency: inv.currency,
    total: money(inv.total)!,
    amountPaid: money(inv.amountPaid)!,
    balanceDue: money(inv.balanceDue)!,
    projectName: inv.project?.name ?? null,
  };
}

/**
 * Client-facing portal. Every query is scoped to the caller's client (resolved from ClientPortalAccess)
 * AND tenant; anything outside that scope is a 404. DTOs are allow-lists of client-safe fields.
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly notifier: PortalNotifier,
    private readonly integrations: PortalIntegrations,
  ) {}

  private scope(tx: Tx): Promise<PortalScope> {
    return resolvePortalScope(tx, requireAuth());
  }

  // ─────────────────────────── Overview ───────────────────────────

  me(): Promise<PortalMeDto> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const profile = await tx.companyProfile.findUnique({ where: { tenantId: s.tenantId } });
      const today = todayIso(profile?.timezone);
      const [client, member, activeProjects, unpaid, pendingQuotes, openRequests] = await Promise.all([
        tx.client.findFirst({ where: { id: s.clientId, tenantId: s.tenantId }, select: { name: true, currency: true } }),
        tx.membership.findFirst({ where: { id: s.membershipId, tenantId: s.tenantId }, select: { user: { select: { firstName: true, lastName: true, email: true } } } }),
        tx.project.count({ where: { ...visibleProjectWhere(s), status: { in: ACTIVE_PROJECT_STATUSES } } }),
        tx.invoice.groupBy({ by: ['currency'], where: unpaidInvoiceWhere(s), _count: { _all: true }, _sum: { balanceDue: true } }),
        // Same rule as QuotationsService.canRespond: sent, still valid and not superseded by a newer version.
        tx.quotation.count({
          where: { AND: [{ tenantId: s.tenantId, clientId: s.clientId, deletedAt: null, status: 'SENT', validUntil: { gte: dbDate(today) } }, notSupersededWhere] },
        }),
        tx.task.count({ where: { ...visibleTaskWhere(s), type: 'SUPPORT', status: { not: 'DONE' } } }),
      ]);
      // "Last active" for the staff view — at most one write every few minutes.
      await tx.membership.updateMany({
        where: { id: s.membershipId, tenantId: s.tenantId, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date(Date.now() - ACTIVITY_SEEN_EVERY_MS) } }] },
        data: { lastActiveAt: new Date() },
      });
      const user = member?.user;
      return {
        client: { id: s.clientId, name: client?.name ?? s.clientName },
        company: {
          name: profile?.displayName ?? 'Your service provider',
          logoUrl: profile?.logoUrl ?? null,
          brandColor: safeBrandColor(profile?.brandColor),
          email: profile?.email ?? null,
          phone: profile?.phone ?? null,
          website: profile?.website ?? null,
        },
        user: {
          name: user ? `${user.firstName} ${user.lastName}`.trim() : '',
          firstName: user?.firstName ?? '',
          email: user?.email ?? '',
        },
        currency: client?.currency ?? profile?.currency ?? 'INR',
        counts: {
          activeProjects,
          unpaidInvoices: unpaid.reduce((n, g) => n + g._count._all, 0),
          pendingQuotes,
          openRequests,
        },
        outstanding: unpaid.map((g) => ({ currency: g.currency, amount: money(g._sum.balanceDue ?? 0)! })),
        features: { quotes: this.integrations.quotesAvailable, onlinePayments: this.integrations.payLinksAvailable },
      };
    });
  }

  activity(q: PortalActivityQuery): Promise<PortalActivityDto[]> {
    return this.db.tenant(async (tx) => this.activityFeed(tx, await this.scope(tx), q));
  }

  // ─────────────────────────── Projects & deliverables ───────────────────────────

  listProjects(): Promise<PortalProjectDto[]> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const rows = await tx.project.findMany({ where: visibleProjectWhere(s), select: projectSelect, orderBy: { updatedAt: 'desc' }, take: 200 });
      const metrics = await this.projectMetrics(tx, s, rows);
      return rows
        .map((p) => this.toProject(p, metrics.get(p.id)!))
        .sort((a, b) => PROJECT_ORDER[a.status] - PROJECT_ORDER[b.status] || b.updatedAt.localeCompare(a.updatedAt));
    });
  }

  getProject(id: string): Promise<PortalProjectDetailDto> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const p = await tx.project.findFirst({ where: { id, ...visibleProjectWhere(s) }, select: projectSelect });
      if (!p) throw notFound('Project');
      const [metrics, milestones, tasks] = await Promise.all([
        this.projectMetrics(tx, s, [p]),
        tx.milestone.findMany({
          where: { tenantId: s.tenantId, projectId: p.id },
          orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { position: 'asc' }],
          select: { id: true, name: true, dueDate: true, status: true, completedAt: true },
          take: 200,
        }),
        tx.task.findMany({
          where: { ...visibleTaskWhere(s), projectId: p.id },
          select: taskSelect,
          orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }],
          take: 500,
        }),
      ]);
      const counts = await this.commentCounts(tx, s, tasks.map((t) => t.id));
      const deliverables = tasks.map((t) => toPortalTask(t, counts.get(t.id) ?? 0));
      const today = todayUtc();
      const msDtos: PortalMilestoneDto[] = milestones.map((m) => {
        const linked = deliverables.filter((d) => d.milestoneId === m.id);
        return {
          id: m.id,
          name: m.name,
          dueDate: dateOnly(m.dueDate),
          status: m.status,
          completedAt: m.completedAt?.toISOString() ?? null,
          overdue: m.status === 'MISSED' || (m.status !== 'COMPLETED' && !!m.dueDate && m.dueDate.getTime() < today.getTime()),
          deliverables: { total: linked.length, done: linked.filter((d) => d.status === 'DONE').length },
        };
      });
      return {
        ...this.toProject(p, metrics.get(p.id)!),
        milestones: msDtos,
        deliverables,
        activity: await this.activityFeed(tx, s, { projectId: p.id, limit: 15 }),
      };
    });
  }

  getTask(id: string): Promise<PortalTaskDetailDto> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const t = await tx.task.findFirst({
        where: { id, ...visibleTaskWhere(s) },
        select: { ...taskSelect, description: true, reporterId: true, reporter: { select: authorSelect } },
      });
      if (!t) throw notFound('Task');
      const comments = await tx.taskComment.findMany({
        where: { tenantId: s.tenantId, taskId: t.id, isInternal: false },
        orderBy: { createdAt: 'asc' },
        select: commentSelect,
        take: 500,
      });
      const isRequest = t.type === 'SUPPORT';
      const reporterIsClient = !!t.reporter && authorKind(t.reporter) === 'CLIENT';
      return {
        ...toPortalTask(t, comments.length),
        isRequest,
        // Deliverable descriptions are written for the team; only the client's own request text is shown.
        description: isRequest && reporterIsClient ? t.description : null,
        priority: isRequest ? t.priority : null,
        requestedBy: isRequest && t.reporter ? { name: authorName(t.reporter), isMe: t.reporterId === s.membershipId } : null,
        comments: comments.map((c) => toComment(c, s.membershipId)),
      };
    });
  }

  addComment(taskId: string, body: string): Promise<PortalCommentDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const task = await tx.task.findFirst({
        where: { id: taskId, ...visibleTaskWhere(s) },
        select: { id: true, number: true, title: true, type: true, projectId: true, assigneeId: true, reporterId: true, project: { select: { code: true, name: true, managerId: true } } },
      });
      if (!task) throw notFound('Task');
      const c = await tx.taskComment.create({
        data: { tenantId: s.tenantId, taskId: task.id, authorId: s.membershipId, body, isInternal: false },
        select: commentSelect,
      });
      const k = key(task);
      await tx.taskActivity.create({
        data: { tenantId: s.tenantId, taskId: task.id, actorId: s.membershipId, type: 'COMMENTED', data: { commentId: c.id, excerpt: body.slice(0, 140), clientVisible: true } },
      });
      await this.events.publish(tx, 'portal.comment_added', {
        taskId: task.id,
        key: k,
        title: task.title,
        projectId: task.projectId,
        clientId: s.clientId,
        commentId: c.id,
        authorMembershipId: s.membershipId,
        authorType: 'CLIENT',
        excerpt: body.slice(0, 280),
      });
      // Team: assignee, reporter and project manager. Colleagues at the client who raised the request: portal link.
      const staff = await this.notifier.staffRecipients(tx, s.tenantId, [task.assigneeId, task.reporterId, task.project.managerId]);
      const colleagues = task.reporterId && task.reporterId !== s.membershipId ? await this.colleagues(tx, s, [task.reporterId]) : [];
      const dedupeKey = `portal.comment:${c.id}`;
      const title = `${auth.name} (${s.clientName}) replied on ${k}: ${task.title}`;
      await this.notifier.notify(tx, s.tenantId, [
        ...staff
          .filter((id) => id !== s.membershipId)
          .map((recipientId) => ({
            recipientId,
            type: 'portal.comment_added' as const,
            title,
            body: excerpt(body, 200),
            link: `/tasks?task=${task.id}`,
            data: { taskId: task.id, commentId: c.id, clientId: s.clientId },
            dedupeKey,
          })),
        ...colleagues.map((recipientId) => ({
          recipientId,
          type: 'portal.comment_added' as const,
          title: `${auth.name} replied on ${task.title}`,
          body: excerpt(body, 200),
          link: portalTaskLink(task),
          data: { taskId: task.id, commentId: c.id },
          dedupeKey,
        })),
      ]);
      return toComment(c, s.membershipId);
    });
  }

  // ─────────────────────────── Support requests ───────────────────────────

  listSupport(q: PortalSupportListQuery): Promise<Paginated<PortalSupportRequestDto>> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const where: Prisma.TaskWhereInput = {
        ...visibleTaskWhere(s),
        type: 'SUPPORT',
        ...(q.projectId ? { projectId: q.projectId } : {}),
        ...(q.status === 'open' ? { status: { not: 'DONE' } } : q.status === 'closed' ? { status: 'DONE' } : {}),
        ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
      };
      const [rows, total] = await Promise.all([
        tx.task.findMany({
          where,
          select: { ...taskSelect, reporterId: true, reporter: { select: authorSelect } },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(q),
        }),
        tx.task.count({ where }),
      ]);
      const counts = await this.commentCounts(tx, s, rows.map((r) => r.id));
      return paginated(
        rows.map((t) => ({
          id: t.id,
          key: key(t),
          title: t.title,
          status: toPortalTaskStatus(t.status),
          priority: t.priority,
          project: { id: t.projectId, name: t.project.name },
          requestedBy: t.reporter ? { name: authorName(t.reporter), isMe: t.reporterId === s.membershipId } : null,
          commentCount: counts.get(t.id) ?? 0,
          createdAt: t.createdAt.toISOString(),
          updatedAt: t.updatedAt.toISOString(),
          completedAt: t.completedAt?.toISOString() ?? null,
        })),
        total,
        q,
      );
    });
  }

  createSupport(input: CreateSupportRequest): Promise<PortalSupportRequestDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const project = await tx.project.findFirst({
        where: { id: input.projectId, ...visibleProjectWhere(s) },
        select: { id: true, code: true, name: true, status: true, managerId: true },
      });
      if (!project || project.status === 'CANCELLED') {
        throw new BadRequestException({
          message: 'Choose one of your active projects',
          code: 'INVALID_PROJECT',
          details: [{ path: 'projectId', message: 'Project not found' }],
        });
      }
      const { taskSequence: number } = await tx.project.update({
        where: { id: project.id },
        data: { taskSequence: { increment: 1 } },
        select: { taskSequence: true },
      });
      const last = await tx.task.aggregate({ where: { tenantId: s.tenantId, projectId: project.id, status: 'TODO', deletedAt: null }, _max: { position: true } });
      const task = await tx.task.create({
        data: {
          tenantId: s.tenantId,
          projectId: project.id,
          number,
          title: input.title,
          description: input.description,
          type: 'SUPPORT',
          status: 'TODO',
          priority: input.priority,
          reporterId: s.membershipId,
          clientVisible: true,
          position: (last._max.position ?? 0) + POSITION_STEP,
        },
        select: { ...taskSelect, reporterId: true },
      });
      const k = `${project.code}-${number}`;
      await tx.taskActivity.create({
        data: { tenantId: s.tenantId, taskId: task.id, actorId: s.membershipId, type: 'CREATED', data: { key: k, status: 'TODO', viaPortal: true } },
      });
      await this.audit.record(tx, {
        action: 'portal.support_requested',
        entityType: 'task',
        entityId: task.id,
        summary: `${auth.name} (${s.clientName}) raised support request ${k} · ${input.title}`,
      });
      const base = { taskId: task.id, key: k, title: task.title, type: task.type, projectId: project.id, projectCode: project.code, actorMembershipId: s.membershipId };
      await this.events.publish(tx, 'task.created', { ...base, status: task.status, priority: task.priority, assigneeMembershipId: null, reporterMembershipId: s.membershipId, viaPortal: true });
      await this.events.publish(tx, 'portal.support_requested', { ...base, clientId: s.clientId, priority: task.priority });
      const staff = await this.notifier.staffRecipients(tx, s.tenantId, [project.managerId], { portalManagers: true });
      await this.notifier.notify(
        tx,
        s.tenantId,
        staff.map((recipientId) => ({
          recipientId,
          type: 'portal.support_requested',
          title: `New support request ${k}: ${task.title}`,
          body: `${s.clientName} · ${auth.name} · ${project.name}`,
          link: `/tasks?task=${task.id}`,
          data: { taskId: task.id, projectId: project.id, clientId: s.clientId },
          dedupeKey: `portal.support_requested:${task.id}`,
        })),
      );
      return {
        id: task.id,
        key: k,
        title: task.title,
        status: toPortalTaskStatus(task.status),
        priority: task.priority,
        project: { id: project.id, name: project.name },
        requestedBy: { name: auth.name, isMe: true },
        commentCount: 0,
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString(),
        completedAt: null,
      };
    });
  }

  // ─────────────────────────── Invoices & payments ───────────────────────────

  listInvoices(q: PortalInvoiceListQuery): Promise<Paginated<PortalInvoiceDto>> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const profile = await tx.companyProfile.findUnique({ where: { tenantId: s.tenantId }, select: { timezone: true } });
      const today = todayIso(profile?.timezone);
      const where: Prisma.InvoiceWhereInput = {
        AND: [
          q.status === 'open' ? unpaidInvoiceWhere(s) : visibleInvoiceWhere(s),
          ...(q.status === 'paid' ? [{ status: 'PAID' as const }] : []),
          ...(q.q ? [{ number: { contains: q.q, mode: 'insensitive' as const } }] : []),
        ],
      };
      const [rows, total] = await Promise.all([
        tx.invoice.findMany({ where, select: invoiceListSelect, orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }], ...pageArgs(q) }),
        tx.invoice.count({ where }),
      ]);
      return paginated(
        rows.map((r) => toInvoice(r, today)),
        total,
        q,
      );
    });
  }

  getInvoice(id: string): Promise<PortalInvoiceDetailDto> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const inv = await tx.invoice.findFirst({
        where: { id, ...visibleInvoiceWhere(s) },
        select: {
          ...invoiceListSelect,
          taxMode: true,
          placeOfSupplyStateCode: true,
          subtotal: true,
          discountTotal: true,
          taxableAmount: true,
          cgstTotal: true,
          sgstTotal: true,
          igstTotal: true,
          taxTotal: true,
          notes: true,
          terms: true,
          sellerSnapshot: true,
          buyerSnapshot: true,
          issuedAt: true,
          client: true,
          items: { orderBy: { position: 'asc' } },
        },
      });
      if (!inv) throw notFound('Invoice');
      const [profile, payments] = await Promise.all([
        tx.companyProfile.findUnique({ where: { tenantId: s.tenantId } }),
        tx.payment.findMany({
          where: { tenantId: s.tenantId, invoiceId: inv.id, status: { in: ['SUCCEEDED', 'REFUNDED'] } },
          orderBy: { receivedAt: 'asc' },
          select: paymentSelect,
        }),
      ]);
      const today = todayIso(profile?.timezone);
      const seller = (inv.sellerSnapshot as unknown as PartySnapshot | null) ?? sellerParty(assertFound(profile, 'Company profile'));
      const buyer = (inv.buyerSnapshot as unknown as PartySnapshot | null) ?? buyerParty(inv.client);
      const base = toInvoice(inv, today);
      return {
        ...base,
        taxMode: inv.taxMode,
        placeOfSupplyStateCode: inv.placeOfSupplyStateCode,
        subtotal: money(inv.subtotal)!,
        discountTotal: money(inv.discountTotal)!,
        taxableAmount: money(inv.taxableAmount)!,
        cgstTotal: money(inv.cgstTotal)!,
        sgstTotal: money(inv.sgstTotal)!,
        igstTotal: money(inv.igstTotal)!,
        taxTotal: money(inv.taxTotal)!,
        notes: inv.notes,
        terms: inv.terms,
        exportNote: inv.taxMode === 'EXPORT' ? EXPORT_NOTE : null,
        seller,
        buyer,
        project: inv.project,
        items: inv.items.map(toInvoiceItemDto),
        payments: payments.map(toPayment),
        issuedAt: inv.issuedAt?.toISOString() ?? null,
        canPay: OPEN_INVOICE.includes(inv.status) && inv.balanceDue.greaterThan(0),
      };
    });
  }

  async payLink(id: string): Promise<PortalPayLinkDto> {
    const target = await this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const inv = await tx.invoice.findFirst({ where: { id, ...visibleInvoiceWhere(s) }, select: { id: true, status: true, balanceDue: true } });
      if (!inv) throw notFound('Invoice');
      if (!OPEN_INVOICE.includes(inv.status) || !inv.balanceDue.greaterThan(0)) throw conflict('This invoice has no balance to pay', 'NOTHING_TO_PAY');
      return { tenantId: s.tenantId, invoiceId: inv.id };
    });
    // Outside the transaction: the gateway may call out to the payment provider.
    return this.integrations.invoicePayLink(target.tenantId, target.invoiceId);
  }

  listPayments(q: PortalPageQuery): Promise<Paginated<PortalPaymentDto>> {
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const where: Prisma.PaymentWhereInput = {
        tenantId: s.tenantId,
        status: { in: ['SUCCEEDED', 'REFUNDED'] },
        OR: [{ invoice: visibleInvoiceWhere(s) }, { invoiceId: null, clientId: s.clientId }],
      };
      const [rows, total] = await Promise.all([
        tx.payment.findMany({ where, select: paymentSelect, orderBy: [{ receivedAt: 'desc' }, { id: 'asc' }], ...pageArgs(q) }),
        tx.payment.count({ where }),
      ]);
      return paginated(rows.map(toPayment), total, q);
    });
  }

  // ─────────────────────────── Quotations (QuotesModule) & documents ───────────────────────────

  async listQuotations(): Promise<ClientQuotationSummaryDto[]> {
    const s = await this.db.tenant((tx) => this.scope(tx));
    return this.integrations.listQuotations(s.tenantId, s.clientId);
  }

  async getQuotation(id: string): Promise<ClientQuotationDetailDto> {
    const s = await this.db.tenant((tx) => this.scope(tx));
    return this.integrations.getQuotation(s.tenantId, s.clientId, id);
  }

  async respondToQuotation(id: string, input: PortalQuoteResponse): Promise<ClientQuotationDetailDto> {
    const auth = requireAuth();
    const s = await this.db.tenant((tx) => this.scope(tx));
    return this.integrations.respondToQuotation({
      tenantId: s.tenantId,
      clientId: s.clientId,
      quotationId: id,
      decision: input.decision,
      actorName: input.name ?? auth.name,
      actorMembershipId: s.membershipId,
      reason: input.reason ?? null,
    });
  }

  async invoicePdf(id: string): Promise<PdfFile> {
    const target = await this.db.tenant(async (tx) => {
      const s = await this.scope(tx);
      const inv = await tx.invoice.findFirst({ where: { id, ...visibleInvoiceWhere(s) }, select: { id: true } });
      if (!inv) throw notFound('Invoice');
      return { tenantId: s.tenantId, invoiceId: inv.id };
    });
    return this.integrations.invoicePdf(target.tenantId, target.invoiceId);
  }

  async quotationPdf(id: string): Promise<PdfFile> {
    const s = await this.db.tenant((tx) => this.scope(tx));
    // Throws 404 unless the quotation is visible to this client.
    await this.integrations.getQuotation(s.tenantId, s.clientId, id);
    return this.integrations.quotationPdf(s.tenantId, id);
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private toProject(p: ProjectRow, m: ProjectMetrics): PortalProjectDto {
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      status: toPortalProjectStatus(p.status),
      progress: m.progress,
      startDate: dateOnly(p.startDate),
      dueDate: dateOnly(p.dueDate),
      completedAt: p.completedAt?.toISOString() ?? null,
      nextMilestone: m.next,
      milestoneCounts: m.milestones,
      deliverableCounts: m.deliverables,
      managerName: p.manager?.user.firstName.trim() || null,
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async projectMetrics(tx: Tx, s: PortalScope, projects: { id: string; status: ProjectRow['status'] }[]): Promise<Map<string, ProjectMetrics>> {
    const ids = projects.map((p) => p.id);
    const out = new Map<string, ProjectMetrics>();
    if (!ids.length) return out;
    const base = { tenantId: s.tenantId, projectId: { in: ids }, deletedAt: null };
    const [all, shared, milestones] = await Promise.all([
      tx.task.groupBy({ by: ['projectId', 'status'], where: base, _count: { _all: true } }),
      tx.task.groupBy({ by: ['projectId', 'status'], where: { ...base, clientVisible: true }, _count: { _all: true } }),
      tx.milestone.findMany({
        where: { tenantId: s.tenantId, projectId: { in: ids } },
        orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { position: 'asc' }],
        select: { id: true, projectId: true, name: true, dueDate: true, status: true },
      }),
    ]);
    const tally = (rows: typeof all, projectId: string) => {
      const mine = rows.filter((r) => r.projectId === projectId);
      return { total: mine.reduce((n, r) => n + r._count._all, 0), done: mine.filter((r) => r.status === 'DONE').reduce((n, r) => n + r._count._all, 0) };
    };
    for (const p of projects) {
      const tasks = tally(all, p.id);
      const ms = milestones.filter((m) => m.projectId === p.id);
      const next = ms.find((m) => m.status !== 'COMPLETED');
      out.set(p.id, {
        progress: p.status === 'COMPLETED' ? 100 : tasks.total > 0 ? Math.round((tasks.done / tasks.total) * 100) : 0,
        deliverables: tally(shared, p.id),
        milestones: { total: ms.length, completed: ms.filter((m) => m.status === 'COMPLETED').length },
        next: next ? { id: next.id, name: next.name, dueDate: dateOnly(next.dueDate), status: next.status } : null,
      });
    }
    return out;
  }

  /** Number of client-visible (non-internal) comments per task. */
  private async commentCounts(tx: Tx, s: PortalScope, taskIds: string[]): Promise<Map<string, number>> {
    if (!taskIds.length) return new Map();
    const rows = await tx.taskComment.groupBy({ by: ['taskId'], where: { tenantId: s.tenantId, taskId: { in: taskIds }, isInternal: false }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.taskId, r._count._all]));
  }

  /** Active portal users of the same client among `ids`. */
  private async colleagues(tx: Tx, s: PortalScope, ids: string[]): Promise<string[]> {
    const rows = await tx.clientPortalAccess.findMany({
      where: { tenantId: s.tenantId, clientId: s.clientId, membershipId: { in: ids }, membership: { status: 'ACTIVE' } },
      select: { membershipId: true },
    });
    return rows.map((r) => r.membershipId);
  }

  /**
   * Client-safe activity: status changes of shared tasks (mapped to client statuses), client-visible
   * comments and completed milestones. Internal comments and field edits never appear here.
   */
  private async activityFeed(tx: Tx, s: PortalScope, opts: { projectId?: string; limit: number }): Promise<PortalActivityDto[]> {
    const projectWhere: Prisma.ProjectWhereInput = { ...visibleProjectWhere(s), ...(opts.projectId ? { id: opts.projectId } : {}) };
    const taskWhere: Prisma.TaskWhereInput = { tenantId: s.tenantId, deletedAt: null, clientVisible: true, project: projectWhere };
    const taskRef = { select: { id: true, number: true, title: true, project: { select: { id: true, code: true, name: true } } } } as const;
    const [statusRows, comments, milestones] = await Promise.all([
      tx.taskActivity.findMany({
        where: { tenantId: s.tenantId, type: 'STATUS_CHANGED', task: taskWhere },
        orderBy: { createdAt: 'desc' },
        take: opts.limit * 3,
        select: { id: true, createdAt: true, data: true, task: taskRef },
      }),
      tx.taskComment.findMany({
        where: { tenantId: s.tenantId, isInternal: false, task: taskWhere },
        orderBy: { createdAt: 'desc' },
        take: opts.limit,
        select: { id: true, body: true, createdAt: true, authorId: true, author: { select: authorSelect }, task: taskRef },
      }),
      tx.milestone.findMany({
        where: { tenantId: s.tenantId, status: 'COMPLETED', completedAt: { not: null }, project: projectWhere },
        orderBy: { completedAt: 'desc' },
        take: opts.limit,
        select: { id: true, name: true, completedAt: true, project: { select: { id: true, name: true } } },
      }),
    ]);
    const items: PortalActivityDto[] = [];
    for (const r of statusRows) {
      const d = (r.data ?? {}) as { from?: unknown; to?: unknown };
      if (!isTaskStatus(d.to)) continue;
      const to = toPortalTaskStatus(d.to);
      if (isTaskStatus(d.from) && toPortalTaskStatus(d.from) === to) continue;
      items.push({
        id: `status:${r.id}`,
        kind: 'TASK_STATUS',
        at: r.createdAt.toISOString(),
        project: { id: r.task.project.id, name: r.task.project.name },
        task: { id: r.task.id, key: key(r.task), title: r.task.title },
        milestone: null,
        status: to,
        author: null,
        excerpt: null,
      });
    }
    for (const c of comments) {
      items.push({
        id: `comment:${c.id}`,
        kind: 'COMMENT',
        at: c.createdAt.toISOString(),
        project: { id: c.task.project.id, name: c.task.project.name },
        task: { id: c.task.id, key: key(c.task), title: c.task.title },
        milestone: null,
        status: null,
        author: c.author ? { name: authorName(c.author), kind: authorKind(c.author), isMe: c.authorId === s.membershipId } : null,
        excerpt: excerpt(c.body),
      });
    }
    for (const m of milestones) {
      items.push({
        id: `milestone:${m.id}`,
        kind: 'MILESTONE_COMPLETED',
        at: m.completedAt!.toISOString(),
        project: m.project,
        task: null,
        milestone: { id: m.id, name: m.name },
        status: null,
        author: null,
        excerpt: null,
      });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, opts.limit);
  }
}
