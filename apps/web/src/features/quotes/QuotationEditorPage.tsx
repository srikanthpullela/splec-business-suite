import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { ChevronLeft, Link2, Send, X } from 'lucide-react';
import {
  DEFAULT_QUOTATION_VALIDITY_DAYS,
  INDIAN_STATES,
  TAX_MODES,
  TAX_MODE_LABELS,
  addDaysIso,
  createQuotationSchema,
  deriveTaxMode,
  updateQuotationSchema,
  type ClientDto,
  type CreateQuotationInput,
  type QuotationDetailDto,
  type TaxMode,
} from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { PageSpinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useClientOptions, useProjectOptions } from '@/features/finance/api';
import { todayLocal } from '@/features/finance/utils';
import { ApiError, apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth, useSession } from '@/lib/auth';
import {
  useCreateQuotation,
  useLeadForQuote,
  useNextQuotationNumber,
  useQuotation,
  useUpdateQuotation,
} from './api';
import {
  LineItemsEditor,
  TotalsCard,
  emptyLine,
  safeTotals,
  type QuoteEditorForm,
} from './components/LineItemsEditor';

const DEFAULT_TERMS =
  'Prices are valid until the date shown above. GST is charged as applicable at the time of invoicing.';

function fromQuotation(q: QuotationDetailDto): QuoteEditorForm {
  return {
    title: q.title,
    clientId: q.clientId,
    projectId: q.projectId ?? '',
    issueDate: q.issueDate,
    validUntil: q.validUntil,
    placeOfSupplyStateCode: q.placeOfSupplyStateCode ?? '',
    introduction: q.introduction ?? '',
    paymentTerms: q.paymentTerms ?? '',
    deliveryTimeline: q.deliveryTimeline ?? '',
    notes: q.notes ?? '',
    terms: q.terms ?? '',
    items: q.items.length
      ? q.items.map((it) => ({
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

export default function QuotationEditorPage() {
  const { id } = useParams<{ id: string }>();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const session = useSession();
  const isEdit = !!id;
  const existing = useQuotation(id);
  const meta = useNextQuotationNumber(can('quotations.create'));
  const clients = useClientOptions();
  const create = useCreateQuotation();
  const update = useUpdateQuotation(id ?? '');
  const [leadId, setLeadId] = useState<string | null>(isEdit ? null : sp.get('leadId'));
  const lead = useLeadForQuote(leadId ?? undefined, can('leads.view'));
  const [modeOverride, setModeOverride] = useState<TaxMode | ''>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<'draft' | 'send' | null>(null);
  const validityTouched = useRef(false);
  const loaded = useRef(false);
  const leadApplied = useRef(false);
  useBreadcrumb(isEdit ? (existing.data?.number ?? null) : 'New quotation');

  const today = todayLocal();
  const form = useForm<QuoteEditorForm>({
    defaultValues: {
      title: '',
      clientId: sp.get('clientId') ?? '',
      projectId: sp.get('projectId') ?? '',
      issueDate: today,
      validUntil: addDaysIso(today, DEFAULT_QUOTATION_VALIDITY_DAYS),
      placeOfSupplyStateCode: '',
      introduction: '',
      paymentTerms: '',
      deliveryTimeline: '',
      notes: '',
      terms: DEFAULT_TERMS,
      items: [emptyLine()],
    },
  });
  const { register, control, setValue, getValues, reset, setError, clearErrors, formState } = form;
  const { errors } = formState;

  useEffect(() => {
    if (existing.data && !loaded.current) {
      loaded.current = true;
      validityTouched.current = true;
      reset(fromQuotation(existing.data));
      setModeOverride(existing.data.taxMode);
      setLeadId(existing.data.leadId);
    }
  }, [existing.data, reset]);

  // Proposal from a lead: reuse its title and, once converted, its client.
  useEffect(() => {
    if (isEdit || !lead.data || leadApplied.current) return;
    leadApplied.current = true;
    if (!getValues('title')) setValue('title', lead.data.title);
    if (!getValues('clientId') && lead.data.convertedClientId)
      setValue('clientId', lead.data.convertedClientId);
  }, [isEdit, lead.data, getValues, setValue]);

  const values = useWatch({ control }) as QuoteEditorForm;
  const clientList: ClientDto[] = useMemo(() => clients.data?.items ?? [], [clients.data]);
  const client = clientList.find((c) => c.id === values.clientId);
  const clientInfo =
    client ??
    (existing.data && existing.data.clientId === values.clientId ? existing.data.client : undefined);
  const projects = useProjectOptions(values.clientId || undefined, !!values.clientId);

  const placeOfSupply = values.placeOfSupplyStateCode || clientInfo?.stateCode || null;
  const autoMode: TaxMode | null = meta.data
    ? deriveTaxMode({
        sellerStateCode: meta.data.sellerStateCode,
        placeOfSupplyStateCode: placeOfSupply,
        clientCountry: clientInfo?.country,
      })
    : null;
  const effectiveMode: TaxMode = modeOverride || autoMode || 'INTRA_STATE';
  useEffect(() => {
    if (modeOverride && autoMode && modeOverride === autoMode) setModeOverride('');
  }, [modeOverride, autoMode]);
  const totals = safeTotals(values.items ?? [], effectiveMode);
  const currency =
    client?.currency ?? existing.data?.currency ?? meta.data?.currency ?? session.tenant?.currency ?? 'INR';

  if (isEdit && existing.isLoading) return <PageSpinner />;
  if (isEdit && existing.isError) return <ErrorState error={existing.error} onRetry={existing.refetch} />;
  if (isEdit && existing.data && existing.data.status !== 'DRAFT') {
    return (
      <Alert variant="warning" title="This quotation has been sent">
        Sent quotations can't be edited — open it and choose “Revise” to create a new version.{' '}
        <Link className="font-medium underline" to={`/finance/quotations/${id}`}>
          Back to quotation
        </Link>
      </Alert>
    );
  }

  const buildPayload = (): CreateQuotationInput | null => {
    clearErrors();
    setFormError(null);
    const v = getValues();
    const items = v.items.filter((it) => it.description.trim() || it.unitPrice);
    const raw = {
      title: v.title,
      clientId: v.clientId,
      leadId: leadId || null,
      projectId: v.projectId || null,
      issueDate: v.issueDate || undefined,
      validUntil: v.validUntil || undefined,
      taxMode: modeOverride || autoMode || null,
      placeOfSupplyStateCode: v.placeOfSupplyStateCode || null,
      introduction: v.introduction,
      paymentTerms: v.paymentTerms,
      deliveryTimeline: v.deliveryTimeline,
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
    const parsed = (isEdit ? updateQuotationSchema : createQuotationSchema).safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const path = issue.path.join('.');
        if (path === 'clientId') setError('clientId', { message: 'Choose a client' });
        else if (path) setError(path as never, { message: issue.message });
      }
      setFormError(parsed.error.issues[0]?.message ?? 'Please fix the highlighted fields');
      return null;
    }
    return parsed.data as CreateQuotationInput;
  };

  const save = async (andSend: boolean) => {
    const payload = buildPayload();
    if (!payload) return;
    setSaving(andSend ? 'send' : 'draft');
    try {
      const saved = isEdit ? await update.mutateAsync(payload) : await create.mutateAsync(payload);
      toast.success(isEdit ? 'Draft saved' : `Quotation ${saved.number} created`);
      navigate(`/finance/quotations/${saved.id}${andSend ? '?send=1' : ''}`, { replace: !isEdit });
    } catch (e) {
      if (isApiError(e) && e.status === 400) {
        for (const issue of (e as ApiError).fieldIssues)
          if (issue.path) setError(issue.path as never, { message: issue.message });
      }
      setFormError(apiErrorMessage(e));
      toast.error("Couldn't save quotation", { description: apiErrorMessage(e) });
    } finally {
      setSaving(null);
    }
  };

  const clientsUnavailable = clients.isError;
  const clientOptions = clientList.map((c) => ({ value: c.id, label: c.name }));
  if (existing.data && !clientList.some((c) => c.id === existing.data!.clientId))
    clientOptions.unshift({ value: existing.data.clientId, label: existing.data.client.name });
  const busy = saving !== null;
  const leadTitle =
    lead.data?.title ??
    (existing.data?.lead && existing.data.lead.id === leadId ? existing.data.lead.title : null);
  const leadNeedsClient = !isEdit && lead.data && !lead.data.convertedClientId && !values.clientId;

  return (
    <>
      <PageHeader
        title={isEdit ? `Edit ${existing.data?.number ?? 'quotation'}` : 'New quotation'}
        description={
          isEdit
            ? 'Drafts can be changed freely until they are sent.'
            : meta.data
              ? `Will be numbered ${meta.data.number} (FY ${meta.data.fiscalYear}).`
              : 'The quotation number is assigned when the draft is saved.'
        }
        breadcrumbs={
          <Link
            to={isEdit ? `/finance/quotations/${id}` : '/finance/quotations'}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-4" /> Back
          </Link>
        }
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => save(false)}
              loading={saving === 'draft'}
              disabled={busy}
            >
              Save draft
            </Button>
            {can('quotations.send') && (
              <Button onClick={() => save(true)} loading={saving === 'send'} disabled={busy}>
                <Send className="size-4" /> Save & send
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

      <form
        onSubmit={(e) => (e.preventDefault(), save(false))}
        noValidate
        className="grid gap-6 xl:grid-cols-[1fr_340px]"
      >
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Proposal</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <FormField
                label="Title"
                required
                error={errors.title?.message}
                description="Shown to the client as the subject of the quotation."
              >
                <Input placeholder="e.g. E-commerce website redesign" {...register('title')} />
              </FormField>
              <FormField label="Introduction" description="Optional opening note shown above the line items.">
                <Textarea
                  rows={3}
                  placeholder="Thank you for the opportunity. This proposal covers…"
                  {...register('introduction')}
                />
              </FormField>
              {leadId && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-subtle px-3 py-2 text-sm">
                  <Link2 className="size-4 text-muted-foreground" />
                  <span className="text-muted-foreground">Linked lead:</span>
                  {can('leads.view') ? (
                    <Link to={`/crm/leads/${leadId}`} className="font-medium hover:underline">
                      {leadTitle ?? 'View lead'}
                    </Link>
                  ) : (
                    <span className="font-medium">{leadTitle ?? 'Lead'}</span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="ml-auto"
                    aria-label="Unlink lead"
                    onClick={() => setLeadId(null)}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              )}
              {leadNeedsClient && (
                <Alert variant="info" title="This lead isn't a client yet">
                  Quotations are addressed to a client. Convert the lead to a client in CRM, or choose an
                  existing client below.
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Client & validity</CardTitle>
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
                      ? [
                          client.gstin ? `GSTIN ${client.gstin}` : 'No GSTIN (B2C)',
                          client.stateCode
                            ? `State ${client.stateCode}`
                            : client.country !== 'IN'
                              ? client.country
                              : 'State not set',
                          client.email ?? 'no email on file',
                        ].join(' · ')
                      : undefined
                }
              >
                <Select
                  {...register('clientId', {
                    onChange: () => {
                      setModeOverride('');
                      setValue('projectId', '');
                    },
                  })}
                  disabled={clients.isLoading || (clientsUnavailable && !existing.data)}
                  placeholder={
                    clients.isLoading
                      ? 'Loading clients…'
                      : clientOptions.length
                        ? 'Select a client'
                        : 'No clients found'
                  }
                  options={clientOptions}
                />
              </FormField>
              <FormField
                label="Project"
                description={
                  projects.isError
                    ? 'Projects unavailable — you can link a project later.'
                    : 'Optional — an existing project this quotation belongs to.'
                }
              >
                <Select
                  {...register('projectId')}
                  disabled={!values.clientId || projects.isError}
                  placeholder={projects.isLoading ? 'Loading…' : 'No project'}
                  options={(projects.data?.items ?? []).map((p) => ({
                    value: p.id,
                    label: `${p.code} · ${p.name}`,
                  }))}
                />
              </FormField>
              <FormField label="Issue date" required error={errors.issueDate?.message}>
                <Input
                  type="date"
                  {...register('issueDate', {
                    onChange: (e) => {
                      if (!validityTouched.current)
                        setValue(
                          'validUntil',
                          addDaysIso(
                            e.target.value || todayLocal(),
                            meta.data?.defaultValidityDays ?? DEFAULT_QUOTATION_VALIDITY_DAYS,
                          ),
                        );
                    },
                  })}
                />
              </FormField>
              <FormField
                label="Valid until"
                required
                error={errors.validUntil?.message}
                description="The client can accept online until the end of this day."
              >
                <Input
                  type="date"
                  {...register('validUntil', { onChange: () => (validityTouched.current = true) })}
                />
              </FormField>
              {clientsUnavailable && !existing.data && (
                <Alert variant="warning" className="md:col-span-2" title="Clients couldn't be loaded">
                  Quotations need a client from the CRM. {apiErrorMessage(clients.error)} Ask an admin for
                  client access, or try again shortly.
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
                description={
                  meta.data?.sellerStateCode
                    ? `Your registered state: ${meta.data.sellerStateCode}`
                    : 'Set your state code in company settings for accurate GST.'
                }
              >
                <Select
                  {...register('placeOfSupplyStateCode')}
                  placeholder={
                    clientInfo?.stateCode ? `Client's state (${clientInfo.stateCode})` : 'Client state'
                  }
                  options={INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))}
                />
              </FormField>
              <FormField
                label="Tax mode"
                description={
                  autoMode
                    ? `Auto-detected: ${TAX_MODE_LABELS[autoMode]}`
                    : meta.isError
                      ? 'Auto-detection unavailable — choose explicitly or let the server decide.'
                      : undefined
                }
              >
                <Select
                  value={modeOverride}
                  onChange={(e) => setModeOverride(e.target.value as TaxMode | '')}
                  options={[
                    { value: '', label: autoMode ? `Auto · ${TAX_MODE_LABELS[autoMode]}` : 'Auto' },
                    ...TAX_MODES.map((m) => ({ value: m, label: TAX_MODE_LABELS[m] })),
                  ]}
                />
              </FormField>
              {effectiveMode === 'EXPORT' && (
                <Alert variant="info" className="md:col-span-2">
                  Export quotations are zero-rated and carry the note “Supply meant for export”.
                </Alert>
              )}
            </CardContent>
          </Card>

          <LineItemsEditor form={form} totals={totals} currency={currency} />

          <Card>
            <CardHeader>
              <CardTitle>Terms</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <FormField label="Payment terms" error={errors.paymentTerms?.message}>
                <Textarea
                  rows={3}
                  placeholder="e.g. 50% advance, balance on delivery"
                  {...register('paymentTerms')}
                />
              </FormField>
              <FormField label="Delivery timeline" error={errors.deliveryTimeline?.message}>
                <Textarea
                  rows={3}
                  placeholder="e.g. 6 weeks from the kick-off call"
                  {...register('deliveryTimeline')}
                />
              </FormField>
              <FormField label="Notes" description="Shown on the quotation (e.g. assumptions, exclusions).">
                <Textarea rows={4} {...register('notes')} />
              </FormField>
              <FormField label="Terms & conditions">
                <Textarea rows={4} {...register('terms')} />
              </FormField>
            </CardContent>
          </Card>
        </div>

        <aside className="xl:sticky xl:top-4 xl:self-start">
          <TotalsCard totals={totals} mode={effectiveMode} currency={currency} />
        </aside>
      </form>
    </>
  );
}
