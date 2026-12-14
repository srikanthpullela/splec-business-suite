import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useForm, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Info } from 'lucide-react';
import {
  BUSINESS_TYPES,
  enumLabel,
  gstStateName,
  updateCompanyProfileSchema,
  type CompanyProfileDto,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select, enumOptions } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { useCompanyProfile, useUpdateCompanyProfile } from '@/features/people/api';
import { BranchesTab, STATE_OPTIONS } from './people-admin/BranchesTab';

type In = z.input<typeof updateCompanyProfileSchema>;
type Out = z.output<typeof updateCompanyProfileSchema>;

const TABS = ['profile', 'tax', 'localization', 'branding', 'branches'] as const;
type Tab = (typeof TABS)[number];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'JPY'];
const LOCALES = [
  { value: 'en-IN', label: 'English (India)' },
  { value: 'en-US', label: 'English (United States)' },
  { value: 'en-GB', label: 'English (United Kingdom)' },
  { value: 'hi-IN', label: 'Hindi (India)' },
];
const FALLBACK_TIMEZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

function timezones(current: string): string[] {
  const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? FALLBACK_TIMEZONES;
  return all.includes(current) ? all : [current, ...all];
}

function toFormValues(p: CompanyProfileDto): In {
  return {
    displayName: p.displayName,
    legalName: p.legalName ?? '',
    logoUrl: p.logoUrl ?? '',
    email: p.email ?? '',
    phone: p.phone ?? '',
    website: p.website ?? '',
    businessType: p.businessType,
    industry: p.industry ?? '',
    registrationNumber: p.registrationNumber ?? '',
    gstin: p.gstin ?? '',
    pan: p.pan ?? '',
    addressLine1: p.addressLine1 ?? '',
    addressLine2: p.addressLine2 ?? '',
    city: p.city ?? '',
    stateCode: p.stateCode ?? '',
    postalCode: p.postalCode ?? '',
    country: p.country,
    currency: p.currency,
    timezone: p.timezone,
    locale: p.locale,
    fiscalYearStartMonth: p.fiscalYearStartMonth,
    invoicePrefix: p.invoicePrefix,
    invoiceNextNumber: p.invoiceNextNumber,
    quotePrefix: p.quotePrefix,
    brandColor: p.brandColor ?? '',
    weeklyDirectorEmailEnabled: p.weeklyDirectorEmailEnabled,
  };
}

/** Which tab each field lives on — used to jump to the first tab with a validation error. */
const FIELD_TAB: Record<string, Tab> = {
  gstin: 'tax',
  pan: 'tax',
  invoicePrefix: 'tax',
  invoiceNextNumber: 'tax',
  quotePrefix: 'tax',
  fiscalYearStartMonth: 'tax',
  currency: 'localization',
  timezone: 'localization',
  locale: 'localization',
  logoUrl: 'branding',
  brandColor: 'branding',
};

export default function CompanySettingsPage() {
  const q = useCompanyProfile();
  const { can, session } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(sp.get('tab') ?? '') ? (sp.get('tab') as Tab) : 'profile';
  const setTab = (t: string) => setSp(() => (t === 'profile' ? new URLSearchParams() : new URLSearchParams({ tab: t })), { replace: true });
  const canManage = can('company.manage');

  return (
    <>
      <PageHeader
        title="Company settings"
        description="Your company profile, GST and invoicing details, localization and branding."
        meta={q.data && <span className="text-xs text-muted-foreground">Last updated {formatDateTime(q.data.updatedAt)}</span>}
      />
      {!canManage && (
        <Alert variant="info" title="View only" className="mb-4">
          You need the “Edit company profile & settings” permission to make changes.
        </Alert>
      )}
      {q.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-9 w-full max-w-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={q.refetch} />
      ) : (
        <SettingsForm profile={q.data} tab={tab} setTab={setTab} canManage={canManage} canManageBranches={can('departments.manage')} canManageDirectorEmail={!!session?.membership && (session.membership.isOwner || ['owner', 'admin'].includes(session.membership.roleKey))} />
      )}
    </>
  );
}

function SettingsForm({
  profile,
  tab,
  setTab,
  canManage,
  canManageBranches,
  canManageDirectorEmail,
}: {
  profile: CompanyProfileDto;
  tab: Tab;
  setTab: (t: string) => void;
  canManage: boolean;
  canManageBranches: boolean;
  canManageDirectorEmail: boolean;
}) {
  const { refreshSession } = useAuth();
  const update = useUpdateCompanyProfile();
  const defaults = useMemo(() => toFormValues(profile), [profile]);
  const form = useForm<In, unknown, Out>({ resolver: zodResolver(updateCompanyProfileSchema), defaultValues: defaults });
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isDirty, isSubmitting },
  } = form;
  useEffect(() => reset(defaults), [defaults, reset]);

  const gstin = watch('gstin');
  useEffect(() => {
    const code = typeof gstin === 'string' ? gstin.trim().slice(0, 2) : '';
    if (/^\d{2}$/.test(code) && gstStateName(code)) setValue('stateCode', code, { shouldDirty: true });
  }, [gstin, setValue]);

  const onInvalid = (errs: FieldErrors<In>) => {
    const first = Object.keys(errs)[0];
    if (first) setTab(FIELD_TAB[first] ?? 'profile');
  };

  const onSubmit = handleSubmit(
    (values) =>
      update
        .mutateAsync(canManageDirectorEmail ? values : (({ weeklyDirectorEmailEnabled: _enabled, ...rest }) => rest)(values))
        .then(async (saved) => {
          toast.success('Company settings saved');
          if (saved.displayName !== profile.displayName || saved.logoUrl !== profile.logoUrl || saved.currency !== profile.currency || saved.timezone !== profile.timezone) {
            await refreshSession();
          }
        })
        .catch((err) => {
          if (applyApiErrors(err, setError)) {
            const path = (err as { fieldIssues?: { path: string }[] }).fieldIssues?.[0]?.path;
            if (path) setTab(FIELD_TAB[path] ?? 'profile');
          } else toast.error("Couldn't save settings", { description: apiErrorMessage(err) });
        }),
    onInvalid,
  );

  const showSaveBar = tab !== 'branches' && canManage;

  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList>
        <TabsTrigger value="profile">Profile</TabsTrigger>
        <TabsTrigger value="tax">Tax & invoicing</TabsTrigger>
        <TabsTrigger value="localization">Localization</TabsTrigger>
        <TabsTrigger value="branding">Branding</TabsTrigger>
        <TabsTrigger value="branches">Branches</TabsTrigger>
      </TabsList>

      <form onSubmit={onSubmit} noValidate>
        <fieldset disabled={!canManage || isSubmitting} className="min-w-0">
          <TabsContent value="profile" forceMount hidden={tab !== 'profile'}>
            <ProfileSection register={register} errors={errors} />
            {canManageDirectorEmail && <Card className="mt-6">
              <CardHeader>
                <CardTitle>Director email summary</CardTitle>
                <CardDescription>Send owners and administrators a weekly summary on Mondays at 9:00 AM India time. Immediate alerts remain enabled.</CardDescription>
              </CardHeader>
              <CardContent>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" {...register('weeklyDirectorEmailEnabled')} />
                  Enable weekly director summary
                </label>
              </CardContent>
            </Card>}
          </TabsContent>
          <TabsContent value="tax" forceMount hidden={tab !== 'tax'}>
            <TaxSection register={register} errors={errors} gstin={typeof gstin === 'string' ? gstin : ''} nextNumber={watch('invoiceNextNumber')} prefix={watch('invoicePrefix')} />
          </TabsContent>
          <TabsContent value="localization" forceMount hidden={tab !== 'localization'}>
            <LocalizationSection register={register} errors={errors} timezone={String(watch('timezone') ?? 'Asia/Kolkata')} locale={String(watch('locale') ?? 'en-IN')} currency={String(watch('currency') ?? 'INR')} />
          </TabsContent>
          <TabsContent value="branding" forceMount hidden={tab !== 'branding'}>
            <BrandingSection
              register={register}
              errors={errors}
              name={String(watch('displayName') ?? '')}
              logoUrl={String(watch('logoUrl') ?? '')}
              brandColor={String(watch('brandColor') ?? '')}
              setColor={(c) => setValue('brandColor', c, { shouldDirty: true, shouldValidate: true })}
            />
          </TabsContent>
        </fieldset>
        {showSaveBar && (
          <div className="sticky bottom-0 z-10 mt-6 flex items-center justify-end gap-2 border-t bg-background/95 py-3 backdrop-blur">
            {isDirty && <span className="mr-auto text-sm text-muted-foreground">You have unsaved changes</span>}
            <Button type="button" variant="outline" disabled={!isDirty || isSubmitting} onClick={() => reset(defaults)}>
              Discard
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
              Save changes
            </Button>
          </div>
        )}
      </form>

      <TabsContent value="branches">
        <BranchesTab canManage={canManageBranches} />
      </TabsContent>
    </Tabs>
  );
}

interface SectionProps {
  register: UseFormRegister<In>;
  errors: FieldErrors<In>;
}

function ProfileSection({ register, errors }: SectionProps) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Company profile</CardTitle>
          <CardDescription>Shown on invoices, quotes and the client portal.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField label="Display name" required error={errors.displayName?.message}>
            <Input {...register('displayName')} />
          </FormField>
          <FormField label="Legal name" error={errors.legalName?.message}>
            <Input placeholder="As registered" {...register('legalName')} />
          </FormField>
          <FormField label="Business type" error={errors.businessType?.message}>
            <Select options={enumOptions(BUSINESS_TYPES, enumLabel)} {...register('businessType')} />
          </FormField>
          <FormField label="Industry" error={errors.industry?.message}>
            <Input placeholder="e.g. Real estate software" {...register('industry')} />
          </FormField>
          <FormField label="Registration number (CIN/LLPIN)" error={errors.registrationNumber?.message}>
            <Input {...register('registrationNumber')} />
          </FormField>
          <FormField label="Website" error={errors.website?.message}>
            <Input type="url" placeholder="https://" {...register('website')} />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input type="email" placeholder="accounts@company.com" {...register('email')} />
          </FormField>
          <FormField label="Phone" error={errors.phone?.message}>
            <Input type="tel" {...register('phone')} />
          </FormField>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Registered address</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField label="Address line 1" error={errors.addressLine1?.message} className="sm:col-span-2">
            <Input {...register('addressLine1')} />
          </FormField>
          <FormField label="Address line 2" error={errors.addressLine2?.message} className="sm:col-span-2">
            <Input {...register('addressLine2')} />
          </FormField>
          <FormField label="City" error={errors.city?.message}>
            <Input {...register('city')} />
          </FormField>
          <FormField label="State (GST state code)" error={errors.stateCode?.message} description="Set automatically when a GSTIN is entered.">
            <Select placeholder="Select state" options={STATE_OPTIONS} {...register('stateCode')} />
          </FormField>
          <FormField label="Postal code" error={errors.postalCode?.message}>
            <Input inputMode="numeric" {...register('postalCode')} />
          </FormField>
          <FormField label="Country (ISO code)" error={errors.country?.message}>
            <Input maxLength={2} className="uppercase" {...register('country')} />
          </FormField>
        </CardContent>
      </Card>
    </div>
  );
}

function TaxSection({ register, errors, gstin, nextNumber, prefix }: SectionProps & { gstin: string; nextNumber: unknown; prefix: unknown }) {
  const code = gstin.trim().slice(0, 2);
  const derived = /^\d{2}$/.test(code) ? gstStateName(code) : null;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>GST & tax identity</CardTitle>
          <CardDescription>Your GSTIN's state decides whether invoices use CGST + SGST or IGST.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="GSTIN"
            error={errors.gstin?.message}
            description={derived ? `State: ${derived} (${code})` : '15 characters, e.g. 29ABCDE1234F1Z5'}
          >
            <Input className="font-mono uppercase" maxLength={15} placeholder="29ABCDE1234F1Z5" {...register('gstin')} />
          </FormField>
          <FormField label="PAN" error={errors.pan?.message} description="Must match characters 3–12 of the GSTIN.">
            <Input className="font-mono uppercase" maxLength={10} placeholder="ABCDE1234F" {...register('pan')} />
          </FormField>
          <FormField label="Fiscal year starts in" error={errors.fiscalYearStartMonth?.message}>
            <Select options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} {...register('fiscalYearStartMonth')} />
          </FormField>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Numbering</CardTitle>
          <CardDescription>Prefixes and the next sequence number used for new documents.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <FormField label="Invoice prefix" required error={errors.invoicePrefix?.message}>
            <Input className="uppercase" maxLength={12} {...register('invoicePrefix')} />
          </FormField>
          <FormField label="Next invoice number" required error={errors.invoiceNextNumber?.message} description="Only increase this; lowering it can create duplicates.">
            <Input type="number" min={1} {...register('invoiceNextNumber')} />
          </FormField>
          <FormField label="Quote prefix" required error={errors.quotePrefix?.message}>
            <Input className="uppercase" maxLength={12} {...register('quotePrefix')} />
          </FormField>
          <p className="text-xs text-muted-foreground sm:col-span-3">
            Next invoice will use prefix <span className="font-mono text-foreground">{String(prefix ?? '')}</span> with number{' '}
            <span className="font-mono text-foreground">{String(nextNumber ?? '')}</span>.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function LocalizationSection({ register, errors, timezone, locale, currency }: SectionProps & { timezone: string; locale: string; currency: string }) {
  const tzs = useMemo(() => timezones(timezone), [timezone]);
  const preview = useMemo(() => {
    try {
      const now = new Date();
      return {
        money: new Intl.NumberFormat(locale, { style: 'currency', currency }).format(1234567.89),
        date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(now),
      };
    } catch {
      return null;
    }
  }, [locale, currency, timezone]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Localization</CardTitle>
        <CardDescription>Default currency, time zone and number/date formats for your company.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField label="Currency" error={errors.currency?.message}>
            <Select options={(CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES]).map((c) => ({ value: c, label: c }))} {...register('currency')} />
          </FormField>
          <FormField label="Time zone" error={errors.timezone?.message}>
            <Select options={tzs.map((t) => ({ value: t, label: t.replace(/_/g, ' ') }))} {...register('timezone')} />
          </FormField>
          <FormField label="Locale" error={errors.locale?.message}>
            <Select options={LOCALES.some((l) => l.value === locale) ? LOCALES : [{ value: locale, label: locale }, ...LOCALES]} {...register('locale')} />
          </FormField>
        </div>
        {preview && (
          <div className="rounded-lg bg-subtle p-3 text-sm">
            <span className="text-muted-foreground">Preview:</span> <span className="font-medium">{preview.money}</span>
            <span className="text-muted-foreground"> · </span>
            <span className="font-medium">{preview.date}</span>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Changing the currency doesn't convert existing invoices or amounts.</p>
      </CardContent>
    </Card>
  );
}

function BrandingSection({
  register,
  errors,
  name,
  logoUrl,
  brandColor,
  setColor,
}: SectionProps & { name: string; logoUrl: string; brandColor: string; setColor: (c: string) => void }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [logoUrl]);
  const validUrl = /^https?:\/\/\S+$/i.test(logoUrl);
  const color = /^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : '#0f3b45';
  return (
    <Card>
      <CardHeader>
        <CardTitle>Branding</CardTitle>
        <CardDescription>Used on invoices, quotes, emails and the client portal.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-[1fr_16rem]">
        <div className="space-y-4">
          <FormField label="Logo URL" error={errors.logoUrl?.message} description="A public HTTPS link to a square PNG or SVG works best.">
            <Input type="url" placeholder="https://cdn.example.com/logo.png" {...register('logoUrl')} />
          </FormField>
          <FormField label="Brand colour" error={errors.brandColor?.message}>
            <div className="flex gap-2">
              <input
                type="color"
                aria-label="Pick brand colour"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-12 cursor-pointer rounded-lg border border-input bg-background p-1 disabled:cursor-not-allowed"
              />
              <Input placeholder="#0f3b45" className="font-mono" maxLength={7} {...register('brandColor')} />
            </div>
          </FormField>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Preview</p>
          <div className="overflow-hidden rounded-xl border">
            <div className="h-2" style={{ backgroundColor: color }} />
            <div className="flex items-center gap-3 p-4">
              {validUrl && !broken ? (
                <img src={logoUrl} alt="Company logo preview" className="size-12 rounded-lg border object-contain" onError={() => setBroken(true)} />
              ) : (
                <Avatar name={name || 'Company'} size="lg" shape="square" />
              )}
              <div className="min-w-0">
                <p className="truncate font-semibold">{name || 'Your company'}</p>
                <p className="text-xs" style={{ color }}>
                  Tax invoice
                </p>
              </div>
            </div>
          </div>
          {validUrl && broken && (
            <p className="flex items-center gap-1 text-xs text-destructive">
              <Info className="size-3" /> The logo couldn't be loaded from this URL.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
