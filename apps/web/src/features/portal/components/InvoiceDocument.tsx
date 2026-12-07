import { useMemo } from 'react';
import { INDIAN_STATES, TAX_MODE_LABELS, paiseToString, toScaledInt, type PartySnapshot, type PortalInvoiceDetailDto } from '@splec/shared';
import { amountInWords } from '@/features/finance/utils';
import { cn, formatCurrency, formatDate } from '@/lib/utils';

/** Print only the document (A4), hiding the portal chrome. Wrap the document in `#portal-doc`. */
export const DOCUMENT_PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm; }
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #portal-doc, #portal-doc * { visibility: visible !important; }
  #portal-doc { position: absolute; left: 0; top: 0; width: 100%; color: #000 !important; background: #fff !important; }
  #portal-doc article { border: 0 !important; box-shadow: none !important; }
  #portal-doc .print-muted { color: #444 !important; }
  #portal-doc tr { page-break-inside: avoid; }
}`;

const stateName = (code: string | null | undefined) => (code ? (INDIAN_STATES.find((s) => s.code === code)?.name ?? code) : null);
const label = 'print-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground';

function Party({ title, p }: { title: string; p: PartySnapshot }) {
  const lines = [
    p.addressLine1,
    p.addressLine2,
    [p.city, p.state ?? stateName(p.stateCode), p.postalCode].filter(Boolean).join(', '),
    p.country && p.country !== 'IN' ? p.country : null,
  ].filter(Boolean);
  return (
    <div className="space-y-0.5 text-sm">
      <div className={label}>{title}</div>
      <div className="text-base font-semibold">{p.name}</div>
      {lines.map((l, i) => (
        <div key={i} className="print-muted text-muted-foreground">
          {l}
        </div>
      ))}
      {p.gstin && (
        <div>
          GSTIN: <span className="font-medium">{p.gstin}</span>
        </div>
      )}
      {p.pan && !p.gstin && <div>PAN: {p.pan}</div>}
      {(p.email || p.phone) && <div className="print-muted text-muted-foreground">{[p.email, p.phone].filter(Boolean).join(' · ')}</div>}
    </div>
  );
}

function Line({ text, value, strong }: { text: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-4', strong && 'text-base font-semibold')}>
      <dt className={strong ? undefined : 'print-muted text-muted-foreground'}>{text}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** The client's copy of a GST invoice — same content as the team's invoice document, responsive on phones. */
export function InvoiceDocument({ inv, logoUrl }: { inv: PortalInvoiceDetailDto; logoUrl?: string | null }) {
  const money = (v: string) => formatCurrency(v, inv.currency);
  const intra = inv.taxMode === 'INTRA_STATE';
  const inter = inv.taxMode === 'INTER_STATE';
  const gst = intra || inter;
  const pos = inv.placeOfSupplyStateCode;
  const taxSummary = useMemo(() => {
    const m = new Map<string, { taxable: bigint; cgst: bigint; sgst: bigint; igst: bigint }>();
    for (const it of inv.items) {
      const rate = String(Number(it.taxRate));
      const r = m.get(rate) ?? { taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n };
      r.taxable += toScaledInt(it.taxableAmount, 2);
      r.cgst += toScaledInt(it.cgstAmount, 2);
      r.sgst += toScaledInt(it.sgstAmount, 2);
      r.igst += toScaledInt(it.igstAmount, 2);
      m.set(rate, r);
    }
    return [...m.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
  }, [inv.items]);

  return (
    <article className="rounded-xl border bg-card p-5 text-card-foreground shadow-xs sm:p-8" aria-label={`Invoice ${inv.number}`}>
      <header className="flex flex-col justify-between gap-6 border-b pb-6 sm:flex-row">
        <div className="space-y-3">
          {logoUrl && <img src={logoUrl} alt="" className="max-h-12 max-w-[180px] object-contain" />}
          <Party title="From" p={inv.seller} />
        </div>
        <div className="text-left sm:text-right">
          <div className="text-2xl font-bold tracking-tight">{gst ? 'TAX INVOICE' : 'INVOICE'}</div>
          <dl className="mt-2 grid grid-cols-[auto_auto] justify-start gap-x-4 gap-y-0.5 text-sm sm:justify-end">
            <dt className="print-muted text-muted-foreground">Invoice no.</dt>
            <dd className="font-medium">{inv.number}</dd>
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
          <div className={label}>Tax treatment</div>
          <div>{TAX_MODE_LABELS[inv.taxMode]}</div>
          {inv.exportNote && <div className="mt-1 font-medium">{inv.exportNote}</div>}
        </div>
      </section>

      {/* Phones: one card per line item. */}
      <ul className="divide-y py-2 sm:hidden print:hidden">
        {inv.items.map((it) => (
          <li key={it.id} className="space-y-1 py-3 text-sm">
            <div className="flex justify-between gap-3">
              <span className="font-medium">{it.description}</span>
              <span className="shrink-0 font-semibold tabular-nums">{money(it.total)}</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {Number(it.quantity)} × {money(it.unitPrice)}
              {Number(it.discountPercent) ? ` · ${Number(it.discountPercent)}% off` : ''}
              {gst ? ` · GST ${Number(it.taxRate)}%` : ''}
              {it.hsnSac ? ` · HSN/SAC ${it.hsnSac}` : ''}
            </div>
          </li>
        ))}
      </ul>

      <div className="-mx-2 hidden overflow-x-auto py-4 sm:block print:block">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="print-muted border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-2 py-2 font-medium">#</th>
              <th className="px-2 py-2 font-medium">Description</th>
              <th className="px-2 py-2 font-medium">HSN/SAC</th>
              <th className="px-2 py-2 text-right font-medium">Qty</th>
              <th className="px-2 py-2 text-right font-medium">Rate</th>
              <th className="px-2 py-2 text-right font-medium">Disc.</th>
              <th className="px-2 py-2 text-right font-medium">Taxable</th>
              {gst && <th className="px-2 py-2 text-right font-medium">GST</th>}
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
                {gst && <td className="px-2 py-2 text-right tabular-nums">{Number(it.taxRate)}%</td>}
                <td className="px-2 py-2 text-right font-medium tabular-nums">{money(it.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="grid gap-6 pt-4 sm:grid-cols-[1fr_300px]">
        <div className="space-y-4 text-sm">
          {gst && taxSummary.length > 0 && (
            <div>
              <div className={cn(label, 'mb-1')}>Tax summary</div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="print-muted border-b text-left text-muted-foreground">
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
                      <td className="py-1">{rate}%</td>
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
            <div className={label}>Amount in words</div>
            <div className="font-medium">{amountInWords(inv.total, inv.currency)}</div>
          </div>
        </div>
        <dl className="space-y-1.5 text-sm">
          <Line text="Subtotal" value={money(inv.subtotal)} />
          {Number(inv.discountTotal) > 0 && <Line text="Discount" value={`− ${money(inv.discountTotal)}`} />}
          <Line text="Taxable value" value={money(inv.taxableAmount)} />
          {intra && <Line text="CGST" value={money(inv.cgstTotal)} />}
          {intra && <Line text="SGST" value={money(inv.sgstTotal)} />}
          {inter && <Line text="IGST" value={money(inv.igstTotal)} />}
          <div className="border-t pt-1.5">
            <Line text="Total" value={money(inv.total)} strong />
          </div>
          {Number(inv.amountPaid) > 0 && <Line text="Amount paid" value={`− ${money(inv.amountPaid)}`} />}
          <Line text="Balance due" value={money(inv.balanceDue)} strong />
        </dl>
      </section>

      {(inv.notes || inv.terms) && (
        <section className="mt-6 grid gap-4 border-t pt-4 text-sm sm:grid-cols-2">
          {inv.notes && (
            <div>
              <div className={label}>Notes</div>
              <p className="whitespace-pre-line">{inv.notes}</p>
            </div>
          )}
          {inv.terms && (
            <div>
              <div className={label}>Terms & conditions</div>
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
