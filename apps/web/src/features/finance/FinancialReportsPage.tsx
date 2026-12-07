import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownToLine, Banknote, Download, FileText, Receipt, TrendingUp, Wallet } from 'lucide-react';
import { enumLabel, type FinanceSummaryDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useListParams } from '@/lib/hooks';
import { cn, formatCompactCurrency, formatCurrency, formatDate } from '@/lib/utils';
import { useFinanceSummary } from './api';
import { downloadCsv, todayLocal } from './utils';

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];

const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const PRESETS: { value: string; label: string; range: () => { from?: string; to?: string } }[] = [
  { value: 'fy', label: 'This fiscal year', range: () => ({}) },
  { value: '30d', label: 'Last 30 days', range: () => ({ from: shift(todayLocal(), -29), to: todayLocal() }) },
  { value: '90d', label: 'Last 90 days', range: () => ({ from: shift(todayLocal(), -89), to: todayLocal() }) },
  { value: '12m', label: 'Last 12 months', range: () => ({ from: shift(todayLocal(), -364), to: todayLocal() }) },
  { value: 'ytd', label: 'Calendar year to date', range: () => ({ from: `${todayLocal().slice(0, 4)}-01-01`, to: todayLocal() }) },
  { value: 'custom', label: 'Custom range', range: () => ({}) },
];

export default function FinancialReportsPage() {
  const { filter, update } = useListParams();
  const preset = filter('period') ?? 'fy';
  const range = preset === 'custom' ? { from: filter('from'), to: filter('to') } : (PRESETS.find((p) => p.value === preset) ?? PRESETS[0]!).range();
  const q = useFinanceSummary(range);
  const s = q.data;
  const cur = s?.currency ?? 'INR';
  const money = (v: string | number | null | undefined) => formatCurrency(v, cur);

  const monthly = useMemo(() => s?.monthly.map((m) => ({ ...m, invoiced: Number(m.invoiced), collected: Number(m.collected), expenses: Number(m.expenses) })) ?? [], [s]);
  const categories = useMemo(() => s?.expensesByCategory.map((c) => ({ name: enumLabel(c.category), value: Number(c.amount) })) ?? [], [s]);
  const clients = useMemo(() => s?.revenueByClient.map((c) => ({ name: c.clientName, invoiced: Number(c.invoiced), collected: Number(c.collected) })) ?? [], [s]);
  const aging = useMemo(() => s?.agingBuckets.map((b) => ({ name: b.label, amount: Number(b.amount), count: b.count })) ?? [], [s]);
  const netNegative = s ? s.netCash.startsWith('-') : false;

  const exportProjects = (d: FinanceSummaryDto) =>
    downloadCsv(
      `project-profitability-${d.to}.csv`,
      ['Code', 'Project', 'Client', 'Contract value', 'Budget', 'Invoiced', 'Collected', 'Direct expenses', 'Gross profit', 'Budget used %', 'Currency'],
      d.projectProfitability.map((p) => [p.code, p.name, p.clientName, p.contractValue, p.budget, p.invoiced, p.collected, p.directExpenses, p.grossProfit, p.budgetUsedPercent, d.currency]),
    );
  const exportClients = (d: FinanceSummaryDto) =>
    downloadCsv(
      `revenue-by-client-${d.from}-to-${d.to}.csv`,
      ['Client', 'Invoiced', 'Collected', 'Outstanding (today)', 'Currency'],
      d.revenueByClient.map((c) => [c.clientName, c.invoiced, c.collected, c.outstanding, d.currency]),
    );
  const exportMonthly = (d: FinanceSummaryDto) =>
    downloadCsv(`monthly-cashflow-${d.to}.csv`, ['Month', 'Invoiced', 'Collected', 'Expenses', 'Currency'], d.monthly.map((m) => [m.month, m.invoiced, m.collected, m.expenses, d.currency]));
  const exportAging = (d: FinanceSummaryDto) =>
    downloadCsv(`receivables-aging-${todayLocal()}.csv`, ['Bucket', 'Invoices', 'Amount', 'Currency'], d.agingBuckets.map((b) => [b.label, b.count, b.amount, d.currency]));

  return (
    <>
      <PageHeader
        title="Financial reports"
        description={s ? `${formatDate(s.from)} – ${formatDate(s.to)}` : 'Revenue, collections, receivables and spend.'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-48">
              <Select aria-label="Period" value={preset} onChange={(e) => update({ period: e.target.value === 'fy' ? undefined : e.target.value })} options={PRESETS.map((p) => ({ value: p.value, label: p.label }))} />
            </div>
            {preset === 'custom' && (
              <>
                <Input aria-label="From" type="date" className="w-40" value={filter('from') ?? ''} onChange={(e) => update({ from: e.target.value || undefined })} />
                <Input aria-label="To" type="date" className="w-40" value={filter('to') ?? ''} onChange={(e) => update({ to: e.target.value || undefined })} />
              </>
            )}
          </div>
        }
      />

      <Alert variant="warning" className="mb-6" title="Management figures">
        {s?.disclaimer ?? 'Management figures for decision support — not audited accounts.'} Amounts include GST as invoiced; receivables and aging are as of today. GST returns (GSTR-1/3B) and P&amp;L statements are planned.
      </Alert>

      {q.isError ? (
        <ErrorState error={q.error} onRetry={q.refetch} />
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard label="Invoiced" icon={FileText} loading={q.isLoading} value={money(s?.invoicedRevenue)} hint="Issued in period (incl. GST)" />
            <StatCard label="Collected" icon={Banknote} loading={q.isLoading} value={money(s?.collected)} hint="Payments received in period" />
            <StatCard
              label="Outstanding"
              icon={Wallet}
              loading={q.isLoading}
              value={money(s?.outstandingReceivables)}
              hint={s ? <span className={Number(s.overdueAmount) > 0 ? 'text-destructive' : undefined}>{money(s.overdueAmount)} overdue · {s.overdueCount} inv.</span> : undefined}
            />
            <StatCard label="Expenses" icon={Receipt} loading={q.isLoading} value={money(s?.expenses)} hint="Approved + paid in period" />
            <StatCard
              label="Net cash"
              icon={TrendingUp}
              loading={q.isLoading}
              value={<span className={netNegative ? 'text-destructive' : 'text-success'}>{money(s?.netCash)}</span>}
              hint="Collected − expenses"
            />
          </div>

          <div className="mb-6 grid gap-6 xl:grid-cols-3">
            <ChartCard title="Monthly: invoiced vs collected vs expenses" className="xl:col-span-2" loading={q.isLoading} onExport={s && (() => exportMonthly(s))}>
              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart data={monthly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} stroke="var(--muted-foreground)" />
                  <YAxis tickFormatter={(v: number) => formatCompactCurrency(v, cur)} tick={{ fontSize: 12 }} stroke="var(--muted-foreground)" width={72} />
                  <RTooltip formatter={(v) => money(Number(v))} contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8 }} />
                  <Legend />
                  <Bar dataKey="invoiced" name="Invoiced" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="collected" name="Collected" fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
                  <Line dataKey="expenses" name="Expenses" stroke="var(--chart-4)" strokeWidth={2} dot={false} type="monotone" />
                </ComposedChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="Expenses by category" loading={q.isLoading} empty={!categories.length && 'No approved expenses in this period.'}>
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie data={categories} dataKey="value" nameKey="name" innerRadius={60} outerRadius={100} paddingAngle={2}>
                    {categories.map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Pie>
                  <RTooltip formatter={(v) => money(Number(v))} contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8 }} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard
              title="Revenue by client (top 10)"
              className="xl:col-span-2"
              loading={q.isLoading}
              empty={!clients.length && 'No invoices or payments in this period.'}
              onExport={s && s.revenueByClient.length ? () => exportClients(s) : undefined}
            >
              <ResponsiveContainer width="100%" height={Math.max(220, clients.length * 36)}>
                <BarChart data={clients} layout="vertical" margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                  <XAxis type="number" tickFormatter={(v: number) => formatCompactCurrency(v, cur)} tick={{ fontSize: 12 }} stroke="var(--muted-foreground)" />
                  <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 12 }} stroke="var(--muted-foreground)" />
                  <RTooltip formatter={(v) => money(Number(v))} contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8 }} />
                  <Legend />
                  <Bar dataKey="invoiced" name="Invoiced" fill="var(--chart-1)" radius={[0, 4, 4, 0]} />
                  <Bar dataKey="collected" name="Collected" fill="var(--chart-2)" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="Receivables aging" loading={q.isLoading} onExport={s && (() => exportAging(s))}>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={aging} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="var(--muted-foreground)" />
                  <YAxis tickFormatter={(v: number) => formatCompactCurrency(v, cur)} tick={{ fontSize: 12 }} stroke="var(--muted-foreground)" width={64} />
                  <RTooltip formatter={(v) => money(Number(v))} contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8 }} />
                  <Bar dataKey="amount" name="Outstanding" radius={[4, 4, 0, 0]}>
                    {aging.map((_, i) => (
                      <Cell key={i} fill={i === 0 ? 'var(--chart-2)' : i < 3 ? 'var(--chart-3)' : 'var(--destructive)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <Link to="/finance/invoices?status=OVERDUE" className="mt-2 inline-block text-sm text-primary hover:underline">
                View overdue invoices →
              </Link>
            </ChartCard>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle>Project profitability</CardTitle>
                <p className="text-sm text-muted-foreground">Lifetime to date · gross profit = invoiced − direct (approved/paid) expenses. Salaries and overheads are not allocated.</p>
              </div>
              {s && s.projectProfitability.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => exportProjects(s)}>
                  <Download className="size-4" /> CSV
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {q.isLoading ? (
                <Skeleton className="h-32 w-full" />
              ) : !s?.projectProfitability.length ? (
                <p className="text-sm text-muted-foreground">No project-linked invoices or expenses yet. Link invoices and expenses to projects to see profitability.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Project</TableHead>
                        <TableHead className="text-right">Contract</TableHead>
                        <TableHead className="text-right">Invoiced</TableHead>
                        <TableHead className="text-right">Collected</TableHead>
                        <TableHead className="text-right">Direct expenses</TableHead>
                        <TableHead className="text-right">Gross profit</TableHead>
                        <TableHead className="text-right">Budget used</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.projectProfitability.map((p) => (
                        <TableRow key={p.projectId}>
                          <TableCell>
                            <Link to={`/projects/${p.projectId}`} className="font-medium hover:underline">
                              {p.code} · {p.name}
                            </Link>
                            {p.clientName && <div className="text-xs text-muted-foreground">{p.clientName}</div>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{money(p.contractValue)}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(p.invoiced)}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(p.collected)}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(p.directExpenses)}</TableCell>
                          <TableCell className={cn('text-right font-medium tabular-nums', p.grossProfit.startsWith('-') ? 'text-destructive' : 'text-success')}>{money(p.grossProfit)}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {p.budgetUsedPercent === null ? (
                              <span className="text-muted-foreground">No budget</span>
                            ) : (
                              <span className={p.budgetUsedPercent > 100 ? 'text-destructive' : p.budgetUsedPercent > 80 ? 'text-warning' : undefined}>
                                {p.budgetUsedPercent}% of {money(p.budget)}
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}

function ChartCard({
  title,
  children,
  className,
  loading,
  empty,
  onExport,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  loading?: boolean;
  empty?: string | false;
  onExport?: (() => void) | false | null;
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{title}</CardTitle>
        {onExport && (
          <Button variant="ghost" size="sm" onClick={onExport} aria-label={`Export ${title} as CSV`}>
            <ArrowDownToLine className="size-4" /> CSV
          </Button>
        )}
      </CardHeader>
      <CardContent>{loading ? <Skeleton className="h-64 w-full" /> : empty ? <p className="py-16 text-center text-sm text-muted-foreground">{empty}</p> : children}</CardContent>
    </Card>
  );
}
