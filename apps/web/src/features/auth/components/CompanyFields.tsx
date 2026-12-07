import { useMemo } from 'react';
import { useFormContext, type FieldValues, type Path } from 'react-hook-form';
import { BUSINESS_TYPES } from '@splec/shared';
import { BUSINESS_TYPE_LABELS, COUNTRY_OPTIONS, CURRENCY_OPTIONS, timezoneOptions } from '@/lib/constants';
import { errorAt, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';

const BUSINESS_TYPE_OPTIONS = BUSINESS_TYPES.map((t) => ({ value: t, label: BUSINESS_TYPE_LABELS[t] }));

/**
 * Company profile fields matching `createCompanySchema`. Must be rendered inside a
 * react-hook-form <FormProvider>. `prefix` is e.g. "company." when nested.
 */
export function CompanyFields({ prefix = '' }: { prefix?: string }) {
  const {
    register,
    formState: { errors },
  } = useFormContext<FieldValues>();
  const tzOptions = useMemo(timezoneOptions, []);
  const name = (n: string) => `${prefix}${n}` as Path<FieldValues>;
  const err = (n: string) => errorAt(errors, `${prefix}${n}`);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label="Company name" required error={err('name')} className="sm:col-span-2">
        <Input placeholder="Acme Digital Pvt. Ltd." autoComplete="organization" {...register(name('name'))} />
      </FormField>
      <FormField label="Business type" required error={err('businessType')}>
        <Select placeholder="Select a type" options={BUSINESS_TYPE_OPTIONS} {...register(name('businessType'))} />
      </FormField>
      <FormField label="Industry" error={err('industry')} description="Optional">
        <Input placeholder="e.g. Fintech, Healthcare" {...register(name('industry'))} />
      </FormField>
      <FormField label="Country" required error={err('country')}>
        <Select options={COUNTRY_OPTIONS} autoComplete="country" {...register(name('country'))} />
      </FormField>
      <FormField label="Currency" required error={err('currency')}>
        <Select options={CURRENCY_OPTIONS} {...register(name('currency'))} />
      </FormField>
      <FormField label="Time zone" required error={err('timezone')} className="sm:col-span-2">
        <Select options={tzOptions} {...register(name('timezone'))} />
      </FormField>
    </div>
  );
}
