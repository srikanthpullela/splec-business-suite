import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type ExpenseCategory } from '@prisma/client';
import { FINANCE_DISCLAIMER, addDaysIso, type AgingBucket, type FinanceSummaryDto, type FinanceSummaryQuery } from '@splec/shared';
import { dateOnly, money } from '../../common/serialize';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { assertFound } from '../../core/errors/app-errors';
import { OPEN_INVOICE_STATUSES, dbDate, monthKey, todayIso, zonedStartOfDay } from './finance.utils';

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;
const BILLED: Prisma.InvoiceWhereInput['status'] = { notIn: ['DRAFT', 'CANCELLED'] };
const SPENT = ['APPROVED', 'PAID'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

class Sums<K> {
  readonly map = new Map<K, Dec>();
  add(k: K, v: Prisma.Decimal.Value) {
    this.map.set(k, (this.map.get(k) ?? new D(0)).add(v));
  }
  get(k: K): Dec {
    return this.map.get(k) ?? new D(0);
  }
}

const sum = (xs: { toString(): string }[]) => xs.reduce<Dec>((a, x) => a.add(x.toString()), new D(0));

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

@Injectable()
export class FinanceSummaryService {
  constructor(private readonly db: Db) {}

  summary(q: FinanceSummaryQuery): Promise<FinanceSummaryDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const profile = assertFound(await tx.companyProfile.findUnique({ where: { tenantId } }), 'Company profile');
      const tz = profile.timezone;
      const today = todayIso(tz);
      const to = q.to ?? today;
      const from = q.from ?? fiscalYearStart(to, profile.fiscalYearStartMonth);
      if (from > to) throw new BadRequestException({ message: '"from" must be on or before "to"', code: 'VALIDATION_ERROR' });
      const fromTs = zonedStartOfDay(from, tz);
      const toTsExcl = zonedStartOfDay(addDaysIso(to, 1), tz);

      // Monthly window: the 12 months ending with the month of `to`.
      const lastMonth = to.slice(0, 7);
      const firstMonth = shiftMonth(lastMonth, -11);
      const winFrom = `${firstMonth}-01`;
      const winToExcl = `${shiftMonth(lastMonth, 1)}-01`;
      const lo = from < winFrom ? from : winFrom;
      const hiExcl = addDaysIso(to, 1) > winToExcl ? addDaysIso(to, 1) : winToExcl;

      const [invoices, payments, expenses, open, projects] = await Promise.all([
        tx.invoice.findMany({
          where: { tenantId, status: BILLED, issueDate: { gte: dbDate(lo), lt: dbDate(hiExcl) } },
          select: { clientId: true, total: true, issueDate: true },
        }),
        tx.payment.findMany({
          where: { tenantId, status: 'SUCCEEDED', receivedAt: { gte: zonedStartOfDay(lo, tz), lt: zonedStartOfDay(hiExcl, tz) } },
          select: { clientId: true, amount: true, receivedAt: true },
        }),
        tx.expense.findMany({
          where: { tenantId, status: { in: [...SPENT] }, expenseDate: { gte: dbDate(lo), lt: dbDate(hiExcl) } },
          select: { category: true, amount: true, expenseDate: true },
        }),
        tx.invoice.findMany({
          where: { tenantId, status: { in: [...OPEN_INVOICE_STATUSES] } },
          select: { clientId: true, balanceDue: true, dueDate: true },
        }),
        tx.project.findMany({
          where: { tenantId, deletedAt: null },
          select: { id: true, code: true, name: true, contractValue: true, budget: true, client: { select: { name: true } } },
        }),
      ]);

      const inRange = (d: string) => d >= from && d <= to;
      const invRange = invoices.filter((i) => inRange(dateOnly(i.issueDate)!));
      const payRange = payments.filter((p) => p.receivedAt >= fromTs && p.receivedAt < toTsExcl);
      const expRange = expenses.filter((e) => inRange(dateOnly(e.expenseDate)!));

      const invoicedRevenue = sum(invRange.map((i) => i.total));
      const collected = sum(payRange.map((p) => p.amount));
      const expenseTotal = sum(expRange.map((e) => e.amount));

      // Receivables & aging (as of today, independent of the period).
      const bucketDefs: { key: AgingBucket['key']; label: string; test: (days: number) => boolean }[] = [
        { key: 'current', label: 'Not yet due', test: (d) => d <= 0 },
        { key: '1_30', label: '1–30 days', test: (d) => d >= 1 && d <= 30 },
        { key: '31_60', label: '31–60 days', test: (d) => d >= 31 && d <= 60 },
        { key: '61_90', label: '61–90 days', test: (d) => d >= 61 && d <= 90 },
        { key: '90_plus', label: '90+ days', test: (d) => d > 90 },
      ];
      const buckets = bucketDefs.map((b) => ({ ...b, amount: new D(0), count: 0 }));
      const todayMs = dbDate(today).getTime();
      let outstanding = new D(0);
      let overdue = new D(0);
      let overdueCount = 0;
      const clientOutstanding = new Sums<string>();
      for (const inv of open) {
        const days = Math.round((todayMs - inv.dueDate.getTime()) / 86_400_000);
        outstanding = outstanding.add(inv.balanceDue);
        clientOutstanding.add(inv.clientId, inv.balanceDue);
        if (days > 0) {
          overdue = overdue.add(inv.balanceDue);
          overdueCount++;
        }
        const b = buckets.find((x) => x.test(days))!;
        b.amount = b.amount.add(inv.balanceDue);
        b.count++;
      }

      // Monthly series.
      const mInv = new Sums<string>();
      const mCol = new Sums<string>();
      const mExp = new Sums<string>();
      for (const i of invoices) mInv.add(dateOnly(i.issueDate)!.slice(0, 7), i.total);
      for (const p of payments) mCol.add(monthKey(p.receivedAt, tz), p.amount);
      for (const e of expenses) mExp.add(dateOnly(e.expenseDate)!.slice(0, 7), e.amount);
      const monthly = Array.from({ length: 12 }, (_, i) => {
        const ym = shiftMonth(firstMonth, i);
        const [y, m] = ym.split('-').map(Number);
        return {
          month: ym,
          label: `${MONTHS[m - 1]} ${String(y).slice(2)}`,
          invoiced: money(mInv.get(ym))!,
          collected: money(mCol.get(ym))!,
          expenses: money(mExp.get(ym))!,
        };
      });

      // Expenses by category (period).
      const byCat = new Map<ExpenseCategory, { amount: Dec; count: number }>();
      for (const e of expRange) {
        const c = byCat.get(e.category) ?? { amount: new D(0), count: 0 };
        c.amount = c.amount.add(e.amount);
        c.count++;
        byCat.set(e.category, c);
      }
      const expensesByCategory = [...byCat.entries()]
        .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
        .map(([category, v]) => ({ category, amount: money(v.amount)!, count: v.count }));

      // Revenue by client (period), top 10.
      const cInv = new Sums<string>();
      const cCol = new Sums<string>();
      for (const i of invRange) cInv.add(i.clientId, i.total);
      for (const p of payRange) if (p.clientId) cCol.add(p.clientId, p.amount);
      const clientIds = [...new Set([...cInv.map.keys(), ...cCol.map.keys()])];
      const clients = clientIds.length ? await tx.client.findMany({ where: { tenantId, id: { in: clientIds } }, select: { id: true, name: true } }) : [];
      const names = new Map(clients.map((c) => [c.id, c.name]));
      const revenueByClient = clientIds
        .map((id) => ({ id, inv: cInv.get(id), col: cCol.get(id) }))
        .sort((a, b) => b.inv.comparedTo(a.inv) || b.col.comparedTo(a.col))
        .slice(0, 10)
        .map((r) => ({
          clientId: r.id,
          clientName: names.get(r.id) ?? 'Unknown client',
          invoiced: money(r.inv)!,
          collected: money(r.col)!,
          outstanding: money(clientOutstanding.get(r.id))!,
        }));

      // Project profitability (lifetime to date).
      const [pInvoiced, pPayments, pExpenses] = await Promise.all([
        tx.invoice.groupBy({ by: ['projectId'], where: { tenantId, status: BILLED, projectId: { not: null } }, _sum: { total: true } }),
        tx.payment.findMany({ where: { tenantId, status: 'SUCCEEDED', invoice: { projectId: { not: null } } }, select: { amount: true, invoice: { select: { projectId: true } } } }),
        tx.expense.groupBy({ by: ['projectId'], where: { tenantId, status: { in: [...SPENT] }, projectId: { not: null } }, _sum: { amount: true } }),
      ]);
      const pi = new Map(pInvoiced.map((g) => [g.projectId!, new D(g._sum.total ?? 0)]));
      const pe = new Map(pExpenses.map((g) => [g.projectId!, new D(g._sum.amount ?? 0)]));
      const pc = new Sums<string>();
      for (const p of pPayments) if (p.invoice?.projectId) pc.add(p.invoice.projectId, p.amount);
      const projectProfitability = projects
        .filter((p) => p.contractValue || pi.has(p.id) || pe.has(p.id) || pc.map.has(p.id))
        .map((p) => {
          const invoiced = pi.get(p.id) ?? new D(0);
          const direct = pe.get(p.id) ?? new D(0);
          return {
            projectId: p.id,
            code: p.code,
            name: p.name,
            clientName: p.client?.name ?? null,
            contractValue: money(p.contractValue),
            budget: money(p.budget),
            invoiced: money(invoiced)!,
            collected: money(pc.get(p.id))!,
            directExpenses: money(direct)!,
            grossProfit: money(invoiced.sub(direct))!,
            budgetUsedPercent: p.budget && p.budget.greaterThan(0) ? Number(direct.div(p.budget).mul(100).toDecimalPlaces(1)) : null,
            _sort: invoiced,
          };
        })
        .sort((a, b) => b._sort.comparedTo(a._sort))
        .slice(0, 50)
        .map(({ _sort, ...rest }) => rest);

      return {
        currency: profile.currency,
        from,
        to,
        invoicedRevenue: money(invoicedRevenue)!,
        collected: money(collected)!,
        outstandingReceivables: money(outstanding)!,
        outstandingCount: open.length,
        overdueAmount: money(overdue)!,
        overdueCount,
        expenses: money(expenseTotal)!,
        netCash: money(collected.sub(expenseTotal))!,
        monthly,
        expensesByCategory,
        revenueByClient,
        projectProfitability,
        agingBuckets: buckets.map((b) => ({ key: b.key, label: b.label, amount: money(b.amount)!, count: b.count })),
        disclaimer: FINANCE_DISCLAIMER,
      };
    });
  }
}

/** First day of the fiscal year containing `date`. */
export function fiscalYearStart(date: string, startMonth: number): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const sm = Math.min(Math.max(startMonth || 1, 1), 12);
  const year = m >= sm ? y : y - 1;
  return `${year}-${String(sm).padStart(2, '0')}-01`;
}
