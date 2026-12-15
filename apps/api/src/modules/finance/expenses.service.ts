import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CreateExpenseInput, ExpenseDto, ExpenseSummaryDto, ExpenseListQuery, MemberRef, Paginated, RejectExpenseInput, UpdateExpenseInput } from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { money } from '../../common/serialize';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { linkPendingAttachments } from '../attachments/attachment-links';
import { dbDate, expenseInclude, toExpenseDto, type ExpenseRow } from './finance.utils';

const SORTABLE = ['expenseDate', 'amount', 'category', 'status', 'createdAt'] as const;
const include = expenseInclude;

@Injectable()
export class ExpensesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  private async members(tx: Tx, rows: ExpenseRow[]): Promise<Map<string, MemberRef>> {
    const ids = [...new Set(rows.flatMap((r) => [r.createdById, r.approvedById]).filter((v): v is string => !!v))];
    if (!ids.length) return new Map();
    const ms = await tx.membership.findMany({ where: { id: { in: ids }, tenantId: requireAuth().tenantId! }, include: memberInclude });
    return new Map(ms.map((m) => [m.id, toMemberRef(m)!]));
  }

  private async dto(tx: Tx, row: ExpenseRow) {
    return toExpenseDto(row, await this.members(tx, [row]), requireAuth());
  }

  private where(tenantId: string, q: Omit<ExpenseListQuery, 'page' | 'pageSize' | 'sort'>): Prisma.ExpenseWhereInput {
      const and: Prisma.ExpenseWhereInput[] = [{ tenantId }];
      if (q.q) and.push({ OR: [{ description: { contains: q.q, mode: 'insensitive' } }, { vendor: { contains: q.q, mode: 'insensitive' } }] });
      if (q.category?.length) and.push({ category: { in: q.category } });
      if (q.status?.length) and.push({ status: { in: q.status } });
      if (q.projectId) and.push({ projectId: q.projectId });
      if (q.from) and.push({ expenseDate: { gte: dbDate(q.from) } });
      if (q.to) and.push({ expenseDate: { lte: dbDate(q.to) } });
      return { AND: and };
  }

  list(q: ExpenseListQuery): Promise<Paginated<ExpenseDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const where = this.where(auth.tenantId!, q);
      const [rows, total] = await Promise.all([
        tx.expense.findMany({ where, include, orderBy: [orderBy(q.sort, SORTABLE, { expenseDate: 'desc' }), { createdAt: 'desc' }], ...pageArgs(q) }),
        tx.expense.count({ where }),
      ]);
      const members = await this.members(tx, rows);
      return paginated(
        rows.map((r) => toExpenseDto(r, members, auth)),
        total,
        q,
      );
    });
  }

  /** Totals by category and status for the same filters as the list (status filter ignored for byStatus). */
  summary(q: ExpenseListQuery): Promise<ExpenseSummaryDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = await tx.companyProfile.findUnique({ where: { tenantId }, select: { currency: true } });
      const [byCat, byStatus] = await Promise.all([
        tx.expense.groupBy({ by: ['category'], where: this.where(tenantId, q), _sum: { amount: true }, _count: { _all: true } }),
        tx.expense.groupBy({ by: ['status'], where: this.where(tenantId, { ...q, status: undefined }), _sum: { amount: true }, _count: { _all: true } }),
      ]);
      const total = byCat.reduce((a, g) => a.add(g._sum.amount ?? 0), new Prisma.Decimal(0));
      return {
        currency: profile?.currency ?? 'INR',
        total: money(total)!,
        count: byCat.reduce((a, g) => a + g._count._all, 0),
        byCategory: byCat
          .map((g) => ({ category: g.category, amount: money(g._sum.amount ?? 0)!, count: g._count._all }))
          .sort((a, b) => Number(b.amount) - Number(a.amount)),
        byStatus: byStatus.map((g) => ({ status: g.status, amount: money(g._sum.amount ?? 0)!, count: g._count._all })),
      };
    });
  }

  get(id: string): Promise<ExpenseDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => this.dto(tx, assertFound(await tx.expense.findFirst({ where: { id, tenantId: auth.tenantId! }, include }), 'Expense')));
  }

  private async checkProject(tx: Tx, projectId: string | null | undefined) {
    if (!projectId) return;
    const p = await tx.project.findFirst({ where: { id: projectId, tenantId: requireAuth().tenantId!, deletedAt: null }, select: { id: true } });
    if (!p) throw new BadRequestException({ message: 'Project not found', code: 'INVALID_PROJECT' });
  }

  create(input: CreateExpenseInput): Promise<ExpenseDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      await this.checkProject(tx, input.projectId);
      assertTax(input.amount, input.taxAmount);
      const profile = await tx.companyProfile.findUnique({ where: { tenantId }, select: { currency: true } });
      const row = await tx.expense.create({
        data: {
          tenantId,
          category: input.category,
          description: input.description,
          vendor: input.vendor ?? null,
          amount: new Prisma.Decimal(String(input.amount)),
          taxAmount: new Prisma.Decimal(String(input.taxAmount)),
          currency: input.currency ?? profile?.currency ?? 'INR',
          expenseDate: dbDate(input.expenseDate),
          projectId: input.projectId ?? null,
          paymentMethod: input.paymentMethod ?? null,
          isRecurring: input.isRecurring,
          notes: input.notes ?? null,
          status: 'SUBMITTED',
          createdById: auth.membershipId,
        },
        include,
      });
      await linkPendingAttachments(tx, auth, input.attachmentIds, { expenseId: row.id });
      await this.audit.record(tx, {
        action: 'expense.created',
        entityType: 'expense',
        entityId: row.id,
        summary: `Submitted expense '${row.description}' (${money(row.amount)} ${row.currency})`,
      });
      await this.events.publish(tx, 'expense.created', {
        expenseId: row.id,
        description: row.description,
        category: row.category,
        amount: money(row.amount)!,
        currency: row.currency,
        projectId: row.projectId,
      });
      return this.dto(tx, input.attachmentIds?.length ? await tx.expense.findUniqueOrThrow({ where: { id: row.id }, include }) : row);
    });
  }

  update(id: string, input: UpdateExpenseInput): Promise<ExpenseDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const before = assertFound(await tx.expense.findFirst({ where: { id, tenantId } }), 'Expense');
      if (before.status === 'PAID') throw conflict('Paid expenses cannot be edited', 'EXPENSE_PAID');
      if (input.projectId !== undefined) await this.checkProject(tx, input.projectId);
      const amount = input.amount !== undefined ? new Prisma.Decimal(String(input.amount)) : before.amount;
      const taxAmount = input.taxAmount !== undefined ? new Prisma.Decimal(String(input.taxAmount)) : before.taxAmount;
      assertTax(amount, taxAmount);
      const data: Prisma.ExpenseUncheckedUpdateInput = {
        ...(input.category !== undefined && { category: input.category }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.vendor !== undefined && { vendor: input.vendor }),
        ...(input.currency !== undefined && { currency: input.currency }),
        ...(input.expenseDate !== undefined && { expenseDate: dbDate(input.expenseDate) }),
        ...(input.projectId !== undefined && { projectId: input.projectId }),
        ...(input.paymentMethod !== undefined && { paymentMethod: input.paymentMethod }),
        ...(input.isRecurring !== undefined && { isRecurring: input.isRecurring }),
        ...(input.notes !== undefined && { notes: input.notes }),
        amount,
        taxAmount,
      };
      const changes = AuditService.diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      // Editing a decided expense sends it back for approval.
      const material = ['amount', 'taxAmount', 'category', 'expenseDate', 'projectId', 'currency'].some((k) => k in changes);
      if (material && before.status !== 'SUBMITTED') Object.assign(data, { status: 'SUBMITTED', approvedById: null, approvedAt: null, rejectionReason: null });
      const row = await tx.expense.update({ where: { id }, data, include });
      await this.audit.record(tx, {
        action: 'expense.updated',
        entityType: 'expense',
        entityId: id,
        summary: `Updated expense '${row.description}'${row.status !== before.status ? ' (re-submitted for approval)' : ''}`,
        changes: changes as Prisma.InputJsonValue,
      });
      if (Object.keys(changes).length) {
        await this.events.publish(tx, 'expense.updated', {
          expenseId: row.id, description: row.description, category: row.category,
          amount: money(row.amount)!, currency: row.currency, projectId: row.projectId, status: row.status,
        });
      }
      return this.dto(tx, row);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const row = assertFound(await tx.expense.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Expense');
      if ((row.status === 'APPROVED' || row.status === 'PAID') && !auth.isOwner) {
        throw conflict('Approved or paid expenses can only be deleted by the company owner', 'EXPENSE_LOCKED');
      }
      await tx.expense.delete({ where: { id } });
      await this.audit.record(tx, {
        action: 'expense.deleted',
        entityType: 'expense',
        entityId: id,
        summary: `Deleted ${row.status.toLowerCase()} expense '${row.description}' (${money(row.amount)} ${row.currency})`,
      });
    });
  }

  private async decide(id: string, allowedFrom: string[], apply: (row: ExpenseRow) => Prisma.ExpenseUncheckedUpdateInput, action: string, verb: string, past: string, selfCheck: boolean) {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const row = assertFound(await tx.expense.findFirst({ where: { id, tenantId: auth.tenantId! }, include }), 'Expense');
      if (!allowedFrom.includes(row.status)) throw conflict(`Cannot ${verb} an expense that is ${row.status.toLowerCase()}`, 'INVALID_EXPENSE_STATUS');
      if (selfCheck && row.createdById && row.createdById === auth.membershipId && !auth.isOwner) {
        throw forbidden('You cannot approve or reject your own expense', 'SELF_APPROVAL');
      }
      const updated = await tx.expense.updateMany({ where: { id, tenantId: auth.tenantId!, status: row.status }, data: apply(row) as Prisma.ExpenseUncheckedUpdateManyInput });
      if (updated.count !== 1) throw conflict('Expense was modified concurrently, please retry', 'CONCURRENT_UPDATE');
      const fresh = assertFound(await tx.expense.findFirst({ where: { id }, include }), 'Expense');
      await this.audit.record(tx, {
        action,
        entityType: 'expense',
        entityId: id,
        summary: `${past} expense '${row.description}' (${money(row.amount)} ${row.currency})`,
        changes: { status: { from: row.status, to: fresh.status }, ...(fresh.rejectionReason ? { reason: fresh.rejectionReason } : {}) },
      });
      if (action === 'expense.approved' || action === 'expense.rejected' || action === 'expense.paid') {
        await this.events.publish(tx, action, {
          expenseId: id,
          description: row.description,
          category: row.category,
          amount: money(row.amount)!,
          currency: row.currency,
          projectId: row.projectId,
          submittedById: row.createdById,
          decidedById: auth.membershipId,
          decidedByName: auth.name,
          ...(action === 'expense.rejected' ? { reason: fresh.rejectionReason } : {}),
        });
      }
      return this.dto(tx, fresh);
    });
  }

  approve(id: string) {
    const auth = requireAuth();
    return this.decide(id, ['SUBMITTED', 'REJECTED'], () => ({ status: 'APPROVED', approvedById: auth.membershipId, approvedAt: new Date(), rejectionReason: null }), 'expense.approved', 'approve', 'Approved', true);
  }

  reject(id: string, input: RejectExpenseInput) {
    const auth = requireAuth();
    return this.decide(
      id,
      ['SUBMITTED', 'APPROVED'],
      () => ({ status: 'REJECTED', approvedById: auth.membershipId, approvedAt: new Date(), rejectionReason: input.reason }),
      'expense.rejected',
      'reject',
      'Rejected',
      true,
    );
  }

  markPaid(id: string) {
    return this.decide(id, ['APPROVED'], () => ({ status: 'PAID' }), 'expense.paid', 'mark as paid', 'Marked as paid', false);
  }
}

function assertTax(amount: Prisma.Decimal | number, tax: Prisma.Decimal | number) {
  if (new Prisma.Decimal(String(tax)).greaterThan(new Prisma.Decimal(String(amount)))) {
    throw new BadRequestException({ message: 'Tax amount cannot exceed the expense amount', code: 'VALIDATION_ERROR' });
  }
}
