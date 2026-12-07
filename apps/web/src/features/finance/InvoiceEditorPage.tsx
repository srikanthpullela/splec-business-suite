import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, ChevronLeft, Plus, Send, Trash } from 'lucide-react';
import {
  GST_RATES,
  INDIAN_STATES,
  TAX_MODES,
  TAX_MODE_LABELS,
  addDaysIso,
  calculateInvoice,
  createInvoiceSchema,
  deriveTaxMode,
  updateInvoiceSchema,
  type ClientDto,
  type CreateInvoiceInput,
  type InvoiceDetailDto,
  type InvoiceTotals,
  type TaxMode,
} from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorState } from '@/components/ui/error-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { PageSpinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth, useSession } from '@/lib/auth';
import { cn, formatCurrency } from '@/lib/utils';
import { useClientOptions, useCreateInvoice, useInvoice, useIssueInvoice, useNextInvoiceNumber, useProjectOptions, useUpdateInvoice } from './api';
import { amountInWords, isDraftNumber, todayLocal } from './utils';

interface LineForm {
  description: string;
  hsnSac: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
}

interface EditorForm {
  clientId: string;
  projectId: string;
  issueDate: string;
  dueDate: string;
  placeOfSupplyStateCode: string;
  notes: string;
  terms: string;
  items: LineForm[];
}

const emptyLine = (): LineForm => ({ description: '', hsnSac: '', quantity: '1', unitPrice: '', discountPercent: '0', taxRate: '18' });

const DEFAULT_TERMS = 'Payment due within the agreed credit period. Please quote the invoice number with your payment.';

function fromInvoice(inv: InvoiceDetailDto): EditorForm {
  return {
    clientId: inv.clientId,
    projectId: inv.projectId ?? '',
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    placeOfSupplyStateCode: inv.placeOfSupplyStateCode ?? '',
    notes: inv.notes ?? '',
    terms: inv.terms ?? '',
    items: inv.items.length
      ? inv.items.map((it) => ({
          description: it.description,
          hsnSac: it.hsnSac ?? '',
          quantity: String(Number(it.quantity)),
          unitPrice: it.unitPrice,
          discountPercent: String(Number(it.discountPercent)),
          taxRate: String(Number(it.taxRate)),
        }))
      : [emptyLine()],
  };
}

function safeTotals(items: LineForm[], mode: TaxMode): InvoiceTotals | null {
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

export default function InvoiceEditorPage() {
  const { id } = useParams<{ id: string }>();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const session = useSession();
  const isEdit = !!id;
  const existing = useInvoice(id);
  const meta = useNextInvoiceNumber();
  const clients = useClientOptions();
  const create = useCreateInvoice();
  const update = useUpdateInvoice(id ?? '');
  const issue = useIssueInvoice();
  const [modeOverride, setModeOverride] = useState<TaxMode | ''>('');
  const [confirmIssue, setConfirmIssue] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const dueTouched = useRef(false);
  const loaded = useRef(false);
  useBreadcrumb(isEdit ? (existing.data ? (isDraftNumber(existing.data.number) ? 'Edit draft' : existing.data.number) : null) : 'New invoice');

  const form = useForm<EditorForm>({
    defaultValues: {
      clientId: sp.get('clientId') ?? '',
      projectId: sp.get('projectId') ?? '',
      issueDate: todayLocal(),
      dueDate: addDaysIso(todayLocal(), 15),
      placeOfSupplyStateCode: '',
      notes: '',
      terms: DEFAULT_TERMS,
      items: [emptyLine()],
    },
  });
  const { register, control, setValue, getValues, reset, setError, clearErrors, formState } = form;
  const { errors, isSubmitting } = formState;
  const { fields, append, remove, move, insert } = useFieldArray({ control, name: 'items' });

  useEffect(() => {
    if (existing.data && !loaded.current) {
      loaded.current = true;
      dueTouched.current = true;
      reset(fromInvoice(existing.data));
      // Preserve an explicit mode choice that differs from what would be auto-derived.
      setModeOverride(existing.data.taxMode);
    }
  }, [existing.data, reset]);

  const values = useWatch({ control }) as EditorForm;
  const clientList: ClientDto[] = useMemo(() => clients.data?.items ?? [], [clients.data]);
  const client = clientList.find((c) => c.id === values.clientId);
  const clientInfo = client ?? (existing.data && existing.data.clientId === values.clientId ? existing.data.client : undefined);
  const projects = useProjectOptions(values.clientId || undefined, !!values.clientId);

  // Due date follows the client's payment terms until the user edits it.
  useEffect(() => {
    if (!client || dueTouched.current) return;
    setValue('dueDate', addDaysIso(getValues('issueDate') || todayLocal(), client.paymentTermsDays));
  }, [client, setValue, getValues]);

  const placeOfSupply = values.placeOfSupplyStateCode || clientInfo?.stateCode || null;
  const autoMode: TaxMode | null = meta.data
    ? deriveTaxMode({ sellerStateCode: meta.data.sellerStateCode, placeOfSupplyStateCode: placeOfSupply, clientCountry: clientInfo?.country })
    : null;
  const effectiveMode: TaxMode = modeOverride || autoMode || 'INTRA_STATE';
  useEffect(() => {
    if (modeOverride && autoMode && modeOverride === autoMode) setModeOverride('');
  }, [modeOverride, autoMode]);
  const totals = safeTotals(values.items ?? [], effectiveMode);
  const currency = client?.currency ?? existing.data?.currency ?? meta.data?.currency ?? session.tenant?.currency ?? 'INR';

  if (isEdit && existing.isLoading) return <PageSpinner />;
  if (isEdit && existing.isError) return <ErrorState error={existing.error} onRetry={existing.refetch} />;
  if (isEdit && existing.data && existing.data.status !== 'DRAFT') {
    return (
      <Alert variant="warning" title="This invoice has been issued">
        Issued invoices can't be edited — cancel it and create a new one if something is wrong.{' '}
        <Link className="font-medium underline" to={`/finance/invoices/${id}`}>
          Back to invoice
        </Link>
      </Alert>
    );
  }

  const buildPayload = (): CreateInvoiceInput | null => {
    clearErrors();
    setFormError(null);
    const v = getValues();
    const items = v.items.filter((it) => it.description.trim() || it.unitPrice);
    const raw = {
      clientId: v.clientId,
      projectId: v.projectId || null,
      issueDate: v.issueDate || undefined,
      dueDate: v.dueDate || undefined,
      taxMode: modeOverride || autoMode || null,
      placeOfSupplyStateCode: v.placeOfSupplyStateCode || null,
      notes: v.notes,
      terms: v.terms,
      items: items.map((it) => ({
        description: it.description,
        hsnSac: it.hsnSac,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        discountPercent: it.discountPercent || 0,
        taxRate: it.taxRate,
      })),
    };
    const parsed = (isEdit ? updateInvoiceSchema : createInvoiceSchema).safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const path = issue.path.join('.');
        if (path === 'clientId') setError('clientId', { message: 'Choose a client' });
        else if (path) setError(path as never, { message: issue.message });
      }
      setFormError(parsed.error.issues[0]?.message ?? 'Please fix the highlighted fields');
      return null;
    }
    return parsed.data as CreateInvoiceInput;
  };

  const save = async (andIssue: boolean) => {
    const payload = buildPayload();
    if (!payload) return;
    let savedId: string | null = null;
    try {
      const saved = isEdit ? await update.mutateAsync(payload) : await create.mutateAsync(payload);
      savedId = saved.id;
      if (andIssue) {
        const issued = await issue.mutateAsync(saved.id);
        toast.success(`Invoice ${issued.number} issued`);
      } else {
        toast.success('Draft saved');
      }
      navigate(`/finance/invoices/${saved.id}`, { replace: !isEdit });
    } catch (e) {
      if (savedId) {
        // Draft was saved but issuing failed — continue from the saved draft so a retry doesn't duplicate it.
        toast.error('Draft saved, but it could not be issued', { description: apiErrorMessage(e) });
        navigate(`/finance/invoices/${savedId}`, { replace: !isEdit });
        return;
      }
      if (isApiError(e) && e.status === 400) {
        for (const issue of (e as ApiError).fieldIssues) if (issue.path) setError(issue.path as never, { message: issue.message });
      }
      setFormError(apiErrorMessage(e));
      toast.error(andIssue ? "Couldn't issue invoice" : "Couldn't save invoice", { description: apiErrorMessage(e) });
    }
  };

  const onLineKeyDown = (e: KeyboardEvent<HTMLElement>, index: number) => {
    if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault();
      if (index === fields.length - 1) append(emptyLine(), { focusName: `items.${index + 1}.description` });
      else form.setFocus(`items.${index + 1}.description`);
    } else if (e.altKey && e.key === 'ArrowUp' && index > 0) {
      e.preventDefault();
      move(index, index - 1);
    } else if (e.altKey && e.key === 'ArrowDown' && index < fields.length - 1) {
      e.preventDefault();
      move(index, index + 1);
    }
  };

  const clientsUnavailable = clients.isError;
  const clientOptions = clientList.map((c) => ({ value: c.id, label: c.name }));
  if (existing.data && !clientList.some((c) => c.id === existing.data!.clientId)) clientOptions.unshift({ value: existing.data.clientId, label: existing.data.client.name });
  const busy = isSubmitting || create.isPending || update.isPending || issue.isPending;
  const canIssue = can('invoices.issue');

  return (
    <>
      <PageHeader
        title={isEdit ? 'Edit draft invoice' : 'New invoice'}
        description={meta.data ? `Will be numbered ${meta.data.number} or later when issued (FY ${meta.data.fiscalYear}).` : 'Drafts get a number only when issued.'}
        breadcrumbs={
          <Link to={isEdit ? `/finance/invoices/${id}` : '/finance/invoices'} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ChevronLeft className="size-4" /> Back
          </Link>
        }
        actions={
          <>
            <Button variant="outline" onClick={() => save(false)} loading={busy && !confirmIssue} disabled={busy}>
              Save draft
            </Button>
            {canIssue && (
              <Button onClick={() => buildPayload() && setConfirmIssue(true)} disabled={busy}>
                <Send className="size-4" /> Save & issue
              </Button>
            )}
          </>
        }
      />

      {formError && (
        <Alert variant="danger" className="mb-4">
          {formError}
        </Alert>
      )}

      <form onSubmit={(e) => (e.preventDefault(), save(false))} noValidate className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Bill to</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <FormField
                label="Client"
                required
                error={errors.clientId?.message}
                description={
                  clientsUnavailable
                    ? `Client list unavailable: ${apiErrorMessage(clients.error)}`
                    : client
                      ? [client.gstin ? `GSTIN ${client.gstin}` : 'No GSTIN (B2C)', client.stateCode ? `State ${client.stateCode}` : client.country !== 'IN' ? client.country : 'State not set', `${client.paymentTermsDays}-day terms`].join(' · ')
                      : undefined
                }
              >
                <Select
                  {...register('clientId', {
                    onChange: () => {
                      dueTouched.current = false;
                      setModeOverride('');
                      setValue('projectId', '');
                    },
                  })}
                  disabled={clients.isLoading || (clientsUnavailable && !existing.data)}
                  placeholder={clients.isLoading ? 'Loading clients…' : clientOptions.length ? 'Select a client' : 'No clients found'}
                  options={clientOptions}
                />
              </FormField>
              <FormField
                label="Project"
                description={projects.isError ? 'Projects unavailable — you can link a project later.' : 'Optional — links revenue to project profitability.'}
              >
                <Select
                  {...register('projectId')}
                  disabled={!values.clientId || projects.isError}
                  placeholder={projects.isLoading ? 'Loading…' : 'No project'}
                  options={(projects.data?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                />
              </FormField>
              <FormField label="Issue date" required error={errors.issueDate?.message}>
                <Input
                  type="date"
                  {...register('issueDate', {
                    onChange: (e) => {
                      if (!dueTouched.current && clientInfo) setValue('dueDate', addDaysIso(e.target.value || todayLocal(), clientInfo.paymentTermsDays));
                    },
                  })}
                />
              </FormField>
              <FormField label="Due date" required error={errors.dueDate?.message} description={clientInfo ? `Client terms: ${clientInfo.paymentTermsDays} days` : undefined}>
                <Input type="date" {...register('dueDate', { onChange: () => (dueTouched.current = true) })} />
              </FormField>
              {clientsUnavailable && !existing.data && (
                <Alert variant="warning" className="md:col-span-2" title="Clients couldn't be loaded">
                  Invoices need a client from the CRM. {apiErrorMessage(clients.error)} Ask an admin for client access, or try again shortly.
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>GST treatment</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <FormField
                label="Place of supply"
                description={meta.data?.sellerStateCode ? `Your registered state: ${meta.data.sellerStateCode}` : 'Set your state code in company settings for accurate GST.'}
              >
                <Select
                  {...register('placeOfSupplyStateCode')}
                  placeholder={clientInfo?.stateCode ? `Client's state (${clientInfo.stateCode})` : 'Client state'}
                  options={INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))}
                />
              </FormField>
              <FormField
                label="Tax mode"
                description={autoMode ? `Auto-detected: ${TAX_MODE_LABELS[autoMode]}` : meta.isError ? 'Auto-detection unavailable — choose explicitly or let the server decide.' : undefined}
              >
                <Select
                  value={modeOverride}
                  onChange={(e) => setModeOverride(e.target.value as TaxMode | '')}
                  options={[{ value: '', label: autoMode ? `Auto · ${TAX_MODE_LABELS[autoMode]}` : 'Auto' }, ...TAX_MODES.map((m) => ({ value: m, label: TAX_MODE_LABELS[m] }))]}
                />
              </FormField>
              {effectiveMode === 'EXPORT' && (
                <Alert variant="info" className="md:col-span-2">
                  Export invoices are zero-rated and will carry the note “Supply meant for export”.
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>Line items</CardTitle>
              <span className="text-xs text-muted-foreground">Enter → next line · Alt+↑/↓ reorder</span>
            </CardHeader>
            <CardContent className="space-y-3">
              {errors.items?.message && <p className="text-sm text-destructive">{errors.items.message}</p>}
              <div className="hidden grid-cols-[minmax(0,1fr)_100px_80px_110px_80px_90px_110px_76px] gap-2 px-1 text-xs font-medium text-muted-foreground lg:grid">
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
                    className="grid grid-cols-2 gap-2 rounded-lg border p-2 lg:grid-cols-[minmax(0,1fr)_100px_80px_110px_80px_90px_110px_76px] lg:border-0 lg:p-0"
                    onKeyDown={(ev) => onLineKeyDown(ev, i)}
                  >
                    <div className="col-span-2 lg:col-span-1">
                      <Input aria-label={`Line ${i + 1} description`} placeholder="Description of goods / services" aria-invalid={!!e?.description} {...register(`items.${i}.description`)} />
                      {e?.description && <p className="mt-1 text-xs text-destructive">{e.description.message}</p>}
                    </div>
                    <Input aria-label={`Line ${i + 1} HSN/SAC`} placeholder="998314" {...register(`items.${i}.hsnSac`)} />
                    <Input aria-label={`Line ${i + 1} quantity`} type="number" inputMode="decimal" step="0.001" min="0" className="text-right" aria-invalid={!!e?.quantity} {...register(`items.${i}.quantity`)} />
                    <Input aria-label={`Line ${i + 1} unit price`} type="number" inputMode="decimal" step="0.01" min="0" placeholder="0.00" className="text-right" aria-invalid={!!e?.unitPrice} {...register(`items.${i}.unitPrice`)} />
                    <Input aria-label={`Line ${i + 1} discount percent`} type="number" inputMode="decimal" step="0.01" min="0" max="100" className="text-right" aria-invalid={!!e?.discountPercent} {...register(`items.${i}.discountPercent`)} />
                    <Select aria-label={`Line ${i + 1} GST rate`} {...register(`items.${i}.taxRate`)} options={GST_RATES.map((r) => ({ value: String(r), label: `${r}%` }))} />
                    <div className="flex items-center justify-end px-1 text-sm font-medium tabular-nums" aria-label={`Line ${i + 1} amount`}>
                      {line ? formatCurrency(line.total, currency) : '—'}
                    </div>
                    <div className="flex items-center justify-end gap-0.5">
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Move line up" disabled={i === 0} onClick={() => move(i, i - 1)}>
                        <ArrowUp className="size-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Move line down" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)}>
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
              <Button type="button" variant="outline" size="sm" onClick={() => append(emptyLine(), { focusName: `items.${fields.length}.description` })}>
                <Plus className="size-4" /> Add line
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-4 pt-5 md:grid-cols-2">
              <FormField label="Notes" description="Shown on the invoice (e.g. bank details, thank-you note).">
                <Textarea rows={4} {...register('notes')} />
              </FormField>
              <FormField label="Terms & conditions">
                <Textarea rows={4} {...register('terms')} />
              </FormField>
            </CardContent>
          </Card>
        </div>

        <aside className="xl:sticky xl:top-4 xl:self-start">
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
                  {Number(totals.discountTotal) > 0 && <Row label="Discount" value={`− ${formatCurrency(totals.discountTotal, currency)}`} />}
                  <Row label="Taxable value" value={formatCurrency(totals.taxableAmount, currency)} />
                  {effectiveMode === 'INTRA_STATE' && (
                    <>
                      <Row label="CGST" value={formatCurrency(totals.cgstTotal, currency)} />
                      <Row label="SGST" value={formatCurrency(totals.sgstTotal, currency)} />
                    </>
                  )}
                  {effectiveMode === 'INTER_STATE' && <Row label="IGST" value={formatCurrency(totals.igstTotal, currency)} />}
                  {(effectiveMode === 'EXPORT' || effectiveMode === 'NO_TAX') && <Row label="GST" value={formatCurrency('0', currency)} />}
                  <div className="my-2 border-t" />
                  <Row label="Total" value={formatCurrency(totals.total, currency)} strong />
                  <p className="pt-1 text-xs text-muted-foreground">{amountInWords(totals.total, currency)}</p>
                </>
              )}
              <p className="pt-2 text-xs text-muted-foreground">{TAX_MODE_LABELS[effectiveMode]} · each line rounded to the paisa, exactly as the server calculates.</p>
            </CardContent>
          </Card>
        </aside>
      </form>

      <ConfirmDialog
        open={confirmIssue}
        onOpenChange={setConfirmIssue}
        title="Save & issue invoice?"
        description={`The invoice will be assigned the next number${meta.data ? ` (${meta.data.number})` : ''} and can no longer be edited — only cancelled.`}
        confirmLabel="Issue invoice"
        onConfirm={() => save(true)}
      />
    </>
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
