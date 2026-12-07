import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { Ban, Banknote, ChevronLeft, Pencil, Printer, Send, Trash, Undo2 } from 'lucide-react';
import {
  INDIAN_STATES,
  TAX_MODE_LABELS,
  enumLabel,
  paiseToString,
  toScaledInt,
  type InvoiceDetailDto,
  type PartySnapshot,
  type PaymentDto,
} from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Alert } from '@/components/ui/alert';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageSpinner } from '@/components/ui/spinner';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatCurrency, formatDate, formatDateTime } from '@/lib/utils';
import { useCancelInvoice, useDeleteInvoice, useInvoice, useIssueInvoice, useRefundPayment } from './api';
import { RecordPaymentDialog } from './components/RecordPaymentDialog';
import { amountInWords, displayStatus, isDraftNumber } from './utils';
import { InvoiceDocumentActions } from './slots/InvoiceDocumentActions';
import { InvoicePaymentActions } from './slots/InvoicePaymentActions';

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm; }
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #invoice-doc, #invoice-doc * { visibility: visible !important; }
  #invoice-doc { position: absolute; left: 0; top: 0; width: 100%; border: 0 !important; box-shadow: none !important; color: #000 !important; background: #fff !important; }
  #invoice-doc .print-muted { color: #444 !important; }
  #invoice-doc table { page-break-inside: auto; }
  #invoice-doc tr { page-break-inside: avoid; }
}`;

const stateName = (code: string | null | undefined) => (code ? (INDIAN_STATES.find((s) => s.code === code)?.name ?? code) : null);

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { can } = useAuth();
  const q = useInvoice(id);
  const issue = useIssueInvoice();
  const cancel = useCancelInvoice();
  const del = useDeleteInvoice();
  const refund = useRefundPayment();
  const [payOpen, setPayOpen] = useState(false);
  const [confirm, setConfirm] = useState<'issue' | 'cancel' | 'delete' | null>(null);
  const [refunding, setRefunding] = useState<PaymentDto | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const inv = q.data;
  const draft = inv?.status === 'DRAFT';
  useBreadcrumb(inv ? (draft ? 'Draft invoice' : inv.number) : null);

  if (q.isLoading) return <PageSpinner />;
  if (q.isError || !inv) return <ErrorState error={q.error} onRetry={q.refetch} />;

  const status = displayStatus(inv);
  const payable = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'].includes(inv.status);
  const hasPayments = inv.payments.some((p) => p.status === 'SUCCEEDED');

  const run = (p: Promise<unknown>, ok: string, fail: string) =>
    p.then(() => toast.success(ok)).catch((e) => {
      toast.error(fail, { description: apiErrorMessage(e) });
      throw e;
    });

  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="mb-4 flex flex-col gap-3 print:hidden sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon-sm" asChild aria-label="Back to invoices">
            <Link to="/finance/invoices">
              <ChevronLeft className="size-4" />
            </Link>
          </Button>
          <h1 className="text-xl font-semibold tracking-tight">{draft ? 'Draft invoice' : inv.number}</h1>
          <StatusBadge status={status} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {draft && can('invoices.update') && (
            <Button variant="outline" asChild>
              <Link to={`/finance/invoices/${inv.id}/edit`}>
                <Pencil className="size-4" /> Edit
              </Link>
            </Button>
          )}
          {draft && can('invoices.delete') && (
            <Button variant="outline" onClick={() => setConfirm('delete')}>
              <Trash className="size-4" /> Delete
            </Button>
          )}
          {draft && can('invoices.issue') && (
            <Button onClick={() => setConfirm('issue')}>
              <Send className="size-4" /> Issue
            </Button>
          )}
          {payable && can('payments.record') && (
            <Button onClick={() => setPayOpen(true)}>
              <Banknote className="size-4" /> Record payment
            </Button>
          )}
          {payable && <InvoicePaymentActions invoiceId={inv.id} invoiceNumber={inv.number} status={inv.status} balanceDue={inv.balanceDue} />}
          {payable && can('invoices.issue') && (
            <Tooltip content={hasPayments ? 'Refund recorded payments before cancelling' : 'Cancel this invoice'}>
              <span>
                <Button variant="outline" disabled={hasPayments} onClick={() => setConfirm('cancel')}>
                  <Ban className="size-4" /> Cancel
                </Button>
              </span>
            </Tooltip>
          )}
          <InvoiceDocumentActions invoiceId={inv.id} invoiceNumber={inv.number} status={inv.status} />
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="size-4" /> Print / Save as PDF
          </Button>
        </div>
      </div>

      {draft && (
        <Alert variant="info" className="mb-4 print:hidden">
          This is a draft — it gets its invoice number and seller/buyer snapshot when issued. Branded PDF generation and recurring invoices are planned for Phase 3; use “Print / Save as PDF” meanwhile.
        </Alert>
      )}
      {inv.status === 'CANCELLED' && (
        <Alert variant="warning" className="mb-4 print:hidden">
          Cancelled {inv.cancelledAt ? formatDateTime(inv.cancelledAt) : ''}. Credit notes are planned for Phase 3.
        </Alert>
      )}

      <div className="grid gap-6 2xl:grid-cols-[1fr_320px]">
        <InvoiceDocument inv={inv} />

        <div className="space-y-6 print:hidden">
          <Card>
            <CardHeader>
              <CardTitle>Payments</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <span className="text-muted-foreground">Paid</span>
                <span className="text-right tabular-nums">{formatCurrency(inv.amountPaid, inv.currency)}</span>
                <span className="text-muted-foreground">Balance due</span>
                <span className="text-right font-medium tabular-nums">{draft || inv.status === 'CANCELLED' ? '—' : formatCurrency(inv.balanceDue, inv.currency)}</span>
              </div>
              {inv.payments.length === 0 ? (
                <p className="text-muted-foreground">No payments recorded.</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {inv.payments.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-2 p-3">
                      <div className="min-w-0">
                        <div className={cn('font-medium tabular-nums', p.status === 'REFUNDED' && 'line-through text-muted-foreground')}>{formatCurrency(p.amount, p.currency)}</div>
                        <div className="text-xs text-muted-foreground">
                          {p.receiptNumber} · {enumLabel(p.method)} · {formatDate(p.receivedAt)}
                          {p.reference ? ` · ${p.reference}` : ''}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <StatusBadge status={p.status} />
                        {p.status === 'SUCCEEDED' && can('payments.refund') && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setRefundReason('');
                              setRefunding(p);
                            }}
                          >
                            <Undo2 className="size-3.5" /> Refund
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
            </CardHeader>
            <CardContent>
              <Timeline inv={inv} />
            </CardContent>
          </Card>
        </div>
      </div>

      <RecordPaymentDialog
        open={payOpen}
        onOpenChange={setPayOpen}
        invoice={payable ? { id: inv.id, number: inv.number, clientName: inv.clientName, balanceDue: inv.balanceDue, currency: inv.currency } : null}
      />
      <ConfirmDialog
        open={confirm === 'issue'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Issue this invoice?"
        description="It will receive the next sequential invoice number and can no longer be edited — only cancelled."
        confirmLabel="Issue invoice"
        onConfirm={() => run(issue.mutateAsync(inv.id), 'Invoice issued', "Couldn't issue invoice")}
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Cancel ${inv.number}?`}
        description="The invoice stays on record (numbers are never reused) but is no longer payable or counted as revenue."
        confirmLabel="Cancel invoice"
        destructive
        onConfirm={() => run(cancel.mutateAsync(inv.id), 'Invoice cancelled', "Couldn't cancel invoice")}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this draft?"
        description="Drafts have no number yet, so deleting is permanent and leaves no gap in your invoice sequence."
        confirmLabel="Delete draft"
        destructive
        onConfirm={() => run(del.mutateAsync(inv.id), 'Draft deleted', "Couldn't delete draft").then(() => navigate('/finance/invoices'))}
      />
      <ConfirmDialog
        open={!!refunding}
        onOpenChange={(o) => !o && setRefunding(null)}
        title={`Record refund of ${refunding ? formatCurrency(refunding.amount, refunding.currency) : ''}?`}
        description="Marks the payment as refunded and restores the invoice balance. This records a refund made outside the app — no money is moved."
        confirmLabel="Record refund"
        destructive
        onConfirm={() => run(refund.mutateAsync({ id: refunding!.id, reason: refundReason || undefined }), 'Refund recorded', "Couldn't record refund")}
      >
        <Input aria-label="Refund reason" placeholder="Reason (optional)" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} />
      </ConfirmDialog>
    </>
  );
}

function Party({ title, p, showState = true }: { title: string; p: PartySnapshot; showState?: boolean }) {
  const lines = [p.addressLine1, p.addressLine2, [p.city, p.state ?? stateName(p.stateCode), p.postalCode].filter(Boolean).join(', '), p.country !== 'IN' ? p.country : null].filter(Boolean);
  return (
    <div className="space-y-0.5 text-sm">
      <div className="print-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      <div className="text-base font-semibold">{p.name}</div>
      {lines.map((l, i) => (
        <div key={i} className="print-muted text-muted-foreground">
          {l}
        </div>
      ))}
      {p.gstin && <div>GSTIN: <span className="font-medium">{p.gstin}</span></div>}
      {p.pan && !p.gstin && <div>PAN: {p.pan}</div>}
      {showState && p.stateCode && (
        <div className="print-muted text-muted-foreground">
          State: {stateName(p.stateCode)} (Code {p.stateCode})
        </div>
      )}
      {(p.email || p.phone) && <div className="print-muted text-muted-foreground">{[p.email, p.phone].filter(Boolean).join(' · ')}</div>}
    </div>
  );
}

function InvoiceDocument({ inv }: { inv: InvoiceDetailDto }) {
  const money = (v: string) => formatCurrency(v, inv.currency);
  const intra = inv.taxMode === 'INTRA_STATE';
  const inter = inv.taxMode === 'INTER_STATE';
  const taxSummary = useMemo(() => {
    const m = new Map<string, { taxable: bigint; cgst: bigint; sgst: bigint; igst: bigint }>();
    for (const it of inv.items) {
      const r = m.get(it.taxRate) ?? { taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n };
      r.taxable += toScaledInt(it.taxableAmount, 2);
      r.cgst += toScaledInt(it.cgstAmount, 2);
      r.sgst += toScaledInt(it.sgstAmount, 2);
      r.igst += toScaledInt(it.igstAmount, 2);
      m.set(it.taxRate, r);
    }
    return [...m.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
  }, [inv.items]);
  const pos = inv.placeOfSupplyStateCode;

  return (
    <article id="invoice-doc" className="rounded-xl border bg-card p-6 text-card-foreground shadow-xs sm:p-8" aria-label="Invoice document">
      <header className="flex flex-col justify-between gap-6 border-b pb-6 sm:flex-row">
        <Party title="From" p={inv.seller} />
        <div className="text-left sm:text-right">
          <div className="text-2xl font-bold tracking-tight">{inv.taxMode === 'EXPORT' || inv.taxMode === 'NO_TAX' ? 'INVOICE' : 'TAX INVOICE'}</div>
          <dl className="mt-2 grid grid-cols-[auto_auto] justify-start gap-x-4 gap-y-0.5 text-sm sm:justify-end">
            <dt className="print-muted text-muted-foreground">Invoice no.</dt>
            <dd className="font-medium">{isDraftNumber(inv.number) ? 'DRAFT' : inv.number}</dd>
            <dt className="print-muted text-muted-foreground">Invoice date</dt>
            <dd>{formatDate(inv.issueDate)}</dd>
            <dt className="print-muted text-muted-foreground">Due date</dt>
            <dd>{formatDate(inv.dueDate)}</dd>
            {pos && (
              <>
                <dt className="print-muted text-muted-foreground">Place of supply</dt>
                <dd>
                  {stateName(pos)} ({pos})
                </dd>
              </>
            )}
            {inv.project && (
              <>
                <dt className="print-muted text-muted-foreground">Project</dt>
                <dd>{inv.project.code}</dd>
              </>
            )}
          </dl>
        </div>
      </header>

      <section className="grid gap-6 border-b py-6 sm:grid-cols-2">
        <Party title="Bill to" p={inv.buyer} />
        <div className="text-sm sm:text-right">
          <div className="print-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tax treatment</div>
          <div>{TAX_MODE_LABELS[inv.taxMode]}</div>
          {inv.exportNote && <div className="mt-1 font-medium">{inv.exportNote}</div>}
        </div>
      </section>

      <div className="-mx-2 overflow-x-auto py-4">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground print-muted">
              <th className="px-2 py-2 font-medium">#</th>
              <th className="px-2 py-2 font-medium">Description</th>
              <th className="px-2 py-2 font-medium">HSN/SAC</th>
              <th className="px-2 py-2 text-right font-medium">Qty</th>
              <th className="px-2 py-2 text-right font-medium">Rate</th>
              <th className="px-2 py-2 text-right font-medium">Disc.</th>
              <th className="px-2 py-2 text-right font-medium">Taxable</th>
              <th className="px-2 py-2 text-right font-medium">GST</th>
              {intra && <th className="px-2 py-2 text-right font-medium">CGST</th>}
              {intra && <th className="px-2 py-2 text-right font-medium">SGST</th>}
              {inter && <th className="px-2 py-2 text-right font-medium">IGST</th>}
              <th className="px-2 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {inv.items.map((it, i) => (
              <tr key={it.id} className="border-b align-top">
                <td className="px-2 py-2 tabular-nums">{i + 1}</td>
                <td className="px-2 py-2">{it.description}</td>
                <td className="px-2 py-2">{it.hsnSac ?? '—'}</td>
                <td className="px-2 py-2 text-right tabular-nums">{Number(it.quantity)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{money(it.unitPrice)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{Number(it.discountPercent) ? `${Number(it.discountPercent)}%` : '—'}</td>
                <td className="px-2 py-2 text-right tabular-nums">{money(it.taxableAmount)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{intra || inter ? `${Number(it.taxRate)}%` : '—'}</td>
                {intra && <td className="px-2 py-2 text-right tabular-nums">{money(it.cgstAmount)}</td>}
                {intra && <td className="px-2 py-2 text-right tabular-nums">{money(it.sgstAmount)}</td>}
                {inter && <td className="px-2 py-2 text-right tabular-nums">{money(it.igstAmount)}</td>}
                <td className="px-2 py-2 text-right font-medium tabular-nums">{money(it.total)}</td>
              </tr>
            ))}
            {inv.items.length === 0 && (
              <tr>
                <td colSpan={12} className="px-2 py-6 text-center text-muted-foreground">
                  No line items yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <section className="grid gap-6 sm:grid-cols-[1fr_300px]">
        <div className="space-y-4 text-sm">
          {(intra || inter) && taxSummary.length > 0 && (
            <div>
              <div className="print-muted mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tax summary</div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-muted-foreground print-muted">
                    <th className="py-1 font-medium">Rate</th>
                    <th className="py-1 text-right font-medium">Taxable</th>
                    {intra && <th className="py-1 text-right font-medium">CGST</th>}
                    {intra && <th className="py-1 text-right font-medium">SGST</th>}
                    {inter && <th className="py-1 text-right font-medium">IGST</th>}
                  </tr>
                </thead>
                <tbody>
                  {taxSummary.map(([rate, v]) => (
                    <tr key={rate} className="border-b">
                      <td className="py-1">{Number(rate)}%</td>
                      <td className="py-1 text-right tabular-nums">{money(paiseToString(v.taxable))}</td>
                      {intra && <td className="py-1 text-right tabular-nums">{money(paiseToString(v.cgst))}</td>}
                      {intra && <td className="py-1 text-right tabular-nums">{money(paiseToString(v.sgst))}</td>}
                      {inter && <td className="py-1 text-right tabular-nums">{money(paiseToString(v.igst))}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div>
            <div className="print-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">Amount in words</div>
            <div className="font-medium">{amountInWords(inv.total, inv.currency)}</div>
          </div>
        </div>
        <dl className="space-y-1.5 text-sm">
          <Line label="Subtotal" value={money(inv.subtotal)} />
          {Number(inv.discountTotal) > 0 && <Line label="Discount" value={`− ${money(inv.discountTotal)}`} />}
          <Line label="Taxable value" value={money(inv.taxableAmount)} />
          {intra && <Line label="CGST" value={money(inv.cgstTotal)} />}
          {intra && <Line label="SGST" value={money(inv.sgstTotal)} />}
          {inter && <Line label="IGST" value={money(inv.igstTotal)} />}
          <div className="border-t pt-1.5">
            <Line label="Total" value={money(inv.total)} strong />
          </div>
          {Number(inv.amountPaid) > 0 && <Line label="Amount paid" value={`− ${money(inv.amountPaid)}`} />}
          {inv.status !== 'DRAFT' && inv.status !== 'CANCELLED' && <Line label="Balance due" value={money(inv.balanceDue)} strong />}
        </dl>
      </section>

      {(inv.notes || inv.terms) && (
        <section className="mt-6 grid gap-4 border-t pt-4 text-sm sm:grid-cols-2">
          {inv.notes && (
            <div>
              <div className="print-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">Notes</div>
              <p className="whitespace-pre-line">{inv.notes}</p>
            </div>
          )}
          {inv.terms && (
            <div>
              <div className="print-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">Terms & conditions</div>
              <p className="whitespace-pre-line">{inv.terms}</p>
            </div>
          )}
        </section>
      )}

      <footer className="print-muted mt-8 flex flex-col justify-between gap-2 border-t pt-4 text-xs text-muted-foreground sm:flex-row">
        <span>This is a computer-generated invoice and does not require a signature.</span>
        <span>For {inv.seller.name}</span>
      </footer>
    </article>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-4', strong && 'text-base font-semibold')}>
      <dt className={strong ? undefined : 'print-muted text-muted-foreground'}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Timeline({ inv }: { inv: InvoiceDetailDto }) {
  const events: { at: string; label: string; tone?: 'success' | 'danger' | 'muted' }[] = [{ at: inv.createdAt, label: 'Draft created' }];
  if (inv.issuedAt) events.push({ at: inv.issuedAt, label: `Issued as ${inv.number}` });
  for (const p of inv.payments) {
    events.push({ at: p.receivedAt, label: `${formatCurrency(p.amount, p.currency)} received (${enumLabel(p.method)}, ${p.receiptNumber})`, tone: 'success' });
    if (p.status === 'REFUNDED') events.push({ at: p.receivedAt, label: `${p.receiptNumber} refunded`, tone: 'muted' });
  }
  if (inv.isOverdue || inv.status === 'OVERDUE') events.push({ at: `${inv.dueDate}T23:59:59`, label: 'Became overdue', tone: 'danger' });
  if (inv.status === 'PAID') events.push({ at: inv.updatedAt, label: 'Paid in full', tone: 'success' });
  if (inv.cancelledAt) events.push({ at: inv.cancelledAt, label: 'Cancelled', tone: 'danger' });
  events.sort((a, b) => a.at.localeCompare(b.at));
  return (
    <ol className="relative space-y-4 border-l pl-4 text-sm">
      {events.map((e, i) => (
        <li key={i} className="relative">
          <span
            className={cn(
              'absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-card',
              e.tone === 'success' ? 'bg-success' : e.tone === 'danger' ? 'bg-destructive' : e.tone === 'muted' ? 'bg-muted-foreground' : 'bg-primary',
            )}
          />
          <div>{e.label}</div>
          <div className="text-xs text-muted-foreground">{e.at.length === 10 ? formatDate(e.at) : formatDateTime(e.at)}</div>
        </li>
      ))}
    </ol>
  );
}
