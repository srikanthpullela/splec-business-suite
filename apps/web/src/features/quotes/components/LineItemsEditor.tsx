import type { KeyboardEvent } from 'react';
import { useFieldArray, type UseFormReturn } from 'react-hook-form';
import { ArrowDown, ArrowUp, Plus, Trash } from 'lucide-react';
import {
  GST_RATES,
  TAX_MODE_LABELS,
  calculateInvoice,
  type InvoiceTotals,
  type TaxMode,
} from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { amountInWords } from '@/features/finance/utils';
import { cn, formatCurrency } from '@/lib/utils';

export interface LineForm {
  description: string;
  hsnSac: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
}

export interface QuoteEditorForm {
  title: string;
  clientId: string;
  projectId: string;
  issueDate: string;
  validUntil: string;
  placeOfSupplyStateCode: string;
  introduction: string;
  paymentTerms: string;
  deliveryTimeline: string;
  notes: string;
  terms: string;
  items: LineForm[];
}

export const emptyLine = (): LineForm => ({
  description: '',
  hsnSac: '',
  quantity: '1',
  unitPrice: '',
  discountPercent: '0',
  taxRate: '18',
});

/** Live totals with the exact shared GST maths (null while a line holds an invalid number). */
export function safeTotals(items: LineForm[], mode: TaxMode): InvoiceTotals | null {
  try {
    return calculateInvoice(
      items.map((i) => ({
        quantity: i.quantity || '0',
        unitPrice: i.unitPrice || '0',
        discountPercent: i.discountPercent || '0',
        taxRate: i.taxRate || '0',
      })),
      mode,
    );
  } catch {
    return null;
  }
}

const GRID = 'lg:grid-cols-[minmax(0,1fr)_100px_80px_110px_80px_90px_110px_76px]';

/** Line items editor — the same interaction model as the invoice editor (Enter → next line, Alt+↑/↓ to reorder). */
export function LineItemsEditor({
  form,
  totals,
  currency,
}: {
  form: UseFormReturn<QuoteEditorForm>;
  totals: InvoiceTotals | null;
  currency: string;
}) {
  const {
    register,
    control,
    setFocus,
    formState: { errors },
  } = form;
  const { fields, append, remove, move, insert } = useFieldArray({ control, name: 'items' });

  const onLineKeyDown = (e: KeyboardEvent<HTMLElement>, index: number) => {
    if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault();
      if (index === fields.length - 1) append(emptyLine(), { focusName: `items.${index + 1}.description` });
      else setFocus(`items.${index + 1}.description`);
    } else if (e.altKey && e.key === 'ArrowUp' && index > 0) {
      e.preventDefault();
      move(index, index - 1);
    } else if (e.altKey && e.key === 'ArrowDown' && index < fields.length - 1) {
      e.preventDefault();
      move(index, index + 1);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Line items</CardTitle>
        <span className="hidden text-xs text-muted-foreground sm:inline">
          Enter → next line · Alt+↑/↓ reorder
        </span>
      </CardHeader>
      <CardContent className="space-y-3">
        {errors.items?.message && <p className="text-sm text-destructive">{errors.items.message}</p>}
        <div className={cn('hidden gap-2 px-1 text-xs font-medium text-muted-foreground lg:grid', GRID)}>
          <span>Description</span>
          <span>HSN/SAC</span>
          <span className="text-right">Qty</span>
          <span className="text-right">Unit price</span>
          <span className="text-right">Disc %</span>
          <span>GST</span>
          <span className="text-right">Amount</span>
          <span />
        </div>
        {fields.map((f, i) => {
          const line = totals?.lines[i];
          const e = errors.items?.[i];
          return (
            <div
              key={f.id}
              className={cn('grid grid-cols-2 gap-2 rounded-lg border p-2 lg:border-0 lg:p-0', GRID)}
              onKeyDown={(ev) => onLineKeyDown(ev, i)}
            >
              <div className="col-span-2 lg:col-span-1">
                <Input
                  aria-label={`Line ${i + 1} description`}
                  placeholder="Description of goods / services"
                  aria-invalid={!!e?.description}
                  {...register(`items.${i}.description`)}
                />
                {e?.description && <p className="mt-1 text-xs text-destructive">{e.description.message}</p>}
              </div>
              <Input
                aria-label={`Line ${i + 1} HSN/SAC`}
                placeholder="998314"
                {...register(`items.${i}.hsnSac`)}
              />
              <Input
                aria-label={`Line ${i + 1} quantity`}
                type="number"
                inputMode="decimal"
                step="0.001"
                min="0"
                className="text-right"
                aria-invalid={!!e?.quantity}
                {...register(`items.${i}.quantity`)}
              />
              <Input
                aria-label={`Line ${i + 1} unit price`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                placeholder="0.00"
                className="text-right"
                aria-invalid={!!e?.unitPrice}
                {...register(`items.${i}.unitPrice`)}
              />
              <Input
                aria-label={`Line ${i + 1} discount percent`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                max="100"
                className="text-right"
                aria-invalid={!!e?.discountPercent}
                {...register(`items.${i}.discountPercent`)}
              />
              <Select
                aria-label={`Line ${i + 1} GST rate`}
                {...register(`items.${i}.taxRate`)}
                options={GST_RATES.map((r) => ({ value: String(r), label: `${r}%` }))}
              />
              <div
                className="flex items-center justify-end px-1 text-sm font-medium tabular-nums"
                aria-label={`Line ${i + 1} amount`}
              >
                {line ? formatCurrency(line.total, currency) : '—'}
              </div>
              <div className="flex items-center justify-end gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Move line up"
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Move line down"
                  disabled={i === fields.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove line"
                  onClick={() => (fields.length === 1 ? (remove(0), insert(0, emptyLine())) : remove(i))}
                >
                  <Trash className="size-3.5" />
                </Button>
              </div>
            </div>
          );
        })}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => append(emptyLine(), { focusName: `items.${fields.length}.description` })}
        >
          <Plus className="size-4" /> Add line
        </Button>
      </CardContent>
    </Card>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between gap-3', strong && 'text-base font-semibold')}>
      <span className={strong ? undefined : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Live totals panel (identical rounding to the server). */
export function TotalsCard({
  totals,
  mode,
  currency,
}: {
  totals: InvoiceTotals | null;
  mode: TaxMode;
  currency: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Totals</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {!totals ? (
          <p className="text-muted-foreground">Enter valid quantities and prices to see totals.</p>
        ) : (
          <>
            <Row label="Subtotal" value={formatCurrency(totals.subtotal, currency)} />
            {Number(totals.discountTotal) > 0 && (
              <Row label="Discount" value={`− ${formatCurrency(totals.discountTotal, currency)}`} />
            )}
            <Row label="Taxable value" value={formatCurrency(totals.taxableAmount, currency)} />
            {mode === 'INTRA_STATE' && (
              <>
                <Row label="CGST" value={formatCurrency(totals.cgstTotal, currency)} />
                <Row label="SGST" value={formatCurrency(totals.sgstTotal, currency)} />
              </>
            )}
            {mode === 'INTER_STATE' && (
              <Row label="IGST" value={formatCurrency(totals.igstTotal, currency)} />
            )}
            {(mode === 'EXPORT' || mode === 'NO_TAX') && (
              <Row label="GST" value={formatCurrency('0', currency)} />
            )}
            <div className="my-2 border-t" />
            <Row label="Total" value={formatCurrency(totals.total, currency)} strong />
            <p className="pt-1 text-xs text-muted-foreground">{amountInWords(totals.total, currency)}</p>
          </>
        )}
        <p className="pt-2 text-xs text-muted-foreground">
          {TAX_MODE_LABELS[mode]} · each line rounded to the paisa, exactly as the server calculates.
        </p>
      </CardContent>
    </Card>
  );
}
