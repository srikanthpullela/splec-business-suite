import { useMemo } from 'react';
import {
  INDIAN_STATES,
  TAX_MODE_LABELS,
  paiseToString,
  toScaledInt,
  type PartySnapshot,
  type QuotationDocumentDto,
} from '@splec/shared';
import { amountInWords } from '@/features/finance/utils';
import { cn, formatCurrency, formatDate } from '@/lib/utils';

const stateName = (code: string | null | undefined) =>
  code ? (INDIAN_STATES.find((s) => s.code === code)?.name ?? code) : null;

function Party({ title, p }: { title: string; p: PartySnapshot }) {
  const lines = [
    p.addressLine1,
    p.addressLine2,
    [p.city, p.state ?? stateName(p.stateCode), p.postalCode].filter(Boolean).join(', '),
    p.country !== 'IN' ? p.country : null,
  ].filter(Boolean);
  return (
    <div className="space-y-0.5 text-sm">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      <div className="text-base font-semibold">{p.name}</div>
      {lines.map((l, i) => (
        <div key={i} className="text-muted-foreground">
          {l}
        </div>
      ))}
      {p.gstin && (
        <div>
          GSTIN: <span className="font-medium">{p.gstin}</span>
        </div>
      )}
      {p.pan && !p.gstin && <div>PAN: {p.pan}</div>}
      {p.stateCode && (
        <div className="text-muted-foreground">
          State: {stateName(p.stateCode)} (Code {p.stateCode})
        </div>
      )}
      {(p.email || p.phone) && (
        <div className="text-muted-foreground">{[p.email, p.phone].filter(Boolean).join(' · ')}</div>
      )}
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-4', strong && 'text-base font-semibold')}>
      <dt className={strong ? undefined : 'text-muted-foreground'}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Block({ title, text }: { title: string; text: string | null }) {
  if (!text?.trim()) return null;
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      <p className="whitespace-pre-line">{text}</p>
    </div>
  );
}

/**
 * The quotation document — same visual language as the invoice document. Used in the app, on the
 * public approval page and mirrored by the server-generated PDF.
 */
export function QuotationDocument({ doc, className }: { doc: QuotationDocumentDto; className?: string }) {
  const money = (v: string) => formatCurrency(v, doc.currency);
  const intra = doc.taxMode === 'INTRA_STATE';
  const inter = doc.taxMode === 'INTER_STATE';
  const pos = doc.placeOfSupplyStateCode;
  const taxSummary = useMemo(() => {
    const m = new Map<string, { taxable: bigint; cgst: bigint; sgst: bigint; igst: bigint }>();
    for (const it of doc.items) {
      const key = String(Number(it.taxRate));
      const r = m.get(key) ?? { taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n };
      r.taxable += toScaledInt(it.taxableAmount, 2);
      r.cgst += toScaledInt(it.cgstAmount, 2);
      r.sgst += toScaledInt(it.sgstAmount, 2);
      r.igst += toScaledInt(it.igstAmount, 2);
      m.set(key, r);
    }
    return [...m.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
  }, [doc.items]);

  return (
    <article
      className={cn('rounded-xl border bg-card p-5 text-card-foreground shadow-xs sm:p-8', className)}
      aria-label="Quotation document"
    >
      <header className="flex flex-col justify-between gap-6 border-b pb-6 sm:flex-row">
        <Party title="From" p={doc.seller} />
        <div className="text-left sm:text-right">
          <div className="text-2xl font-bold tracking-tight">QUOTATION</div>
          <dl className="mt-2 grid grid-cols-[auto_auto] justify-start gap-x-4 gap-y-0.5 text-sm sm:justify-end">
            <dt className="text-muted-foreground">Quotation no.</dt>
            <dd className="font-medium">{doc.number}</dd>
            <dt className="text-muted-foreground">Date</dt>
            <dd>{formatDate(doc.issueDate)}</dd>
            <dt className="text-muted-foreground">Valid until</dt>
            <dd>{formatDate(doc.validUntil)}</dd>
            {doc.version > 1 && (
              <>
                <dt className="text-muted-foreground">Version</dt>
                <dd>v{doc.version}</dd>
              </>
            )}
            {pos && (
              <>
                <dt className="text-muted-foreground">Place of supply</dt>
                <dd>
                  {stateName(pos)} ({pos})
                </dd>
              </>
            )}
          </dl>
        </div>
      </header>

      <section className="grid gap-6 border-b py-6 sm:grid-cols-2">
        <Party title="Prepared for" p={doc.buyer} />
        <div className="text-sm sm:text-right">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Tax treatment
          </div>
          <div>{TAX_MODE_LABELS[doc.taxMode]}</div>
          {doc.exportNote && <div className="mt-1 font-medium">{doc.exportNote}</div>}
        </div>
      </section>

      <section className="border-b py-5">
        <h2 className="text-lg font-semibold tracking-tight">{doc.title}</h2>
        {doc.introduction && (
          <p className="mt-1.5 whitespace-pre-line text-sm text-muted-foreground">{doc.introduction}</p>
        )}
      </section>

      {/* Phones: stacked lines instead of a wide table. */}
      <ul className="divide-y py-2 sm:hidden" aria-label="Line items">
        {doc.items.map((it, i) => (
          <li key={`${it.position}-${i}`} className="py-3 text-sm">
            <div className="flex justify-between gap-3">
              <span className="font-medium">
                {i + 1}. {it.description}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{money(it.total)}</span>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {Number(it.quantity)} × {money(it.unitPrice)}
              {Number(it.discountPercent) ? ` · ${Number(it.discountPercent)}% off` : ''}
              {intra || inter ? ` · GST ${Number(it.taxRate)}%` : ''}
              {it.hsnSac ? ` · HSN/SAC ${it.hsnSac}` : ''}
            </div>
          </li>
        ))}
        {doc.items.length === 0 && (
          <li className="py-6 text-center text-sm text-muted-foreground">No line items yet.</li>
        )}
      </ul>

      <div className="-mx-2 hidden overflow-x-auto py-4 sm:block">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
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
            {doc.items.map((it, i) => (
              <tr key={`${it.position}-${i}`} className="border-b align-top">
                <td className="px-2 py-2 tabular-nums">{i + 1}</td>
                <td className="px-2 py-2">{it.description}</td>
                <td className="px-2 py-2">{it.hsnSac ?? '—'}</td>
                <td className="px-2 py-2 text-right tabular-nums">{Number(it.quantity)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{money(it.unitPrice)}</td>
                <td className="px-2 py-2 text-right tabular-nums">
                  {Number(it.discountPercent) ? `${Number(it.discountPercent)}%` : '—'}
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{money(it.taxableAmount)}</td>
                <td className="px-2 py-2 text-right tabular-nums">
                  {intra || inter ? `${Number(it.taxRate)}%` : '—'}
                </td>
                {intra && <td className="px-2 py-2 text-right tabular-nums">{money(it.cgstAmount)}</td>}
                {intra && <td className="px-2 py-2 text-right tabular-nums">{money(it.sgstAmount)}</td>}
                {inter && <td className="px-2 py-2 text-right tabular-nums">{money(it.igstAmount)}</td>}
                <td className="px-2 py-2 text-right font-medium tabular-nums">{money(it.total)}</td>
              </tr>
            ))}
            {doc.items.length === 0 && (
              <tr>
                <td colSpan={12} className="px-2 py-6 text-center text-muted-foreground">
                  No line items yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <section className="grid gap-6 pt-2 sm:grid-cols-[1fr_300px]">
        <div className="order-2 space-y-4 text-sm sm:order-1">
          {(intra || inter) && taxSummary.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Tax summary
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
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
                      {intra && (
                        <td className="py-1 text-right tabular-nums">{money(paiseToString(v.cgst))}</td>
                      )}
                      {intra && (
                        <td className="py-1 text-right tabular-nums">{money(paiseToString(v.sgst))}</td>
                      )}
                      {inter && (
                        <td className="py-1 text-right tabular-nums">{money(paiseToString(v.igst))}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Amount in words
            </div>
            <div className="font-medium">{amountInWords(doc.total, doc.currency)}</div>
          </div>
        </div>
        <dl className="order-1 space-y-1.5 text-sm sm:order-2">
          <Line label="Subtotal" value={money(doc.subtotal)} />
          {Number(doc.discountTotal) > 0 && <Line label="Discount" value={`− ${money(doc.discountTotal)}`} />}
          <Line label="Taxable value" value={money(doc.taxableAmount)} />
          {intra && <Line label="CGST" value={money(doc.cgstTotal)} />}
          {intra && <Line label="SGST" value={money(doc.sgstTotal)} />}
          {inter && <Line label="IGST" value={money(doc.igstTotal)} />}
          <div className="border-t pt-1.5">
            <Line label="Total" value={money(doc.total)} strong />
          </div>
        </dl>
      </section>

      {(doc.paymentTerms || doc.deliveryTimeline || doc.notes || doc.terms) && (
        <section className="mt-6 grid gap-4 border-t pt-4 text-sm sm:grid-cols-2">
          <Block title="Payment terms" text={doc.paymentTerms} />
          <Block title="Delivery timeline" text={doc.deliveryTimeline} />
          <Block title="Notes" text={doc.notes} />
          <Block title="Terms & conditions" text={doc.terms} />
        </section>
      )}

      <footer className="mt-8 flex flex-col justify-between gap-2 border-t pt-4 text-xs text-muted-foreground sm:flex-row">
        <span>This is a computer-generated quotation and does not require a signature.</span>
        <span>For {doc.seller.name}</span>
      </footer>
    </article>
  );
}
