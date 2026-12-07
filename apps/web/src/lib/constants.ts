import type { BusinessType } from '@splec/shared';
import type { SelectOption } from '@/components/ui/select';

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  SOFTWARE_DEVELOPMENT: 'Software development',
  IT_CONSULTING: 'IT consulting',
  IT_SERVICES: 'IT services & support',
  MARKETING_AGENCY: 'Marketing / digital agency',
  DESIGN_STUDIO: 'Design studio',
  CONSULTING: 'Business consulting',
  PROFESSIONAL_SERVICES: 'Professional services',
  OTHER: 'Something else',
};

export const COUNTRY_OPTIONS: SelectOption[] = [
  { value: 'IN', label: 'India' },
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'AE', label: 'United Arab Emirates' },
  { value: 'SG', label: 'Singapore' },
  { value: 'AU', label: 'Australia' },
  { value: 'CA', label: 'Canada' },
  { value: 'DE', label: 'Germany' },
  { value: 'NL', label: 'Netherlands' },
  { value: 'IE', label: 'Ireland' },
  { value: 'NZ', label: 'New Zealand' },
  { value: 'ZA', label: 'South Africa' },
];

export const CURRENCY_OPTIONS: SelectOption[] = [
  { value: 'INR', label: 'INR — Indian rupee (₹)' },
  { value: 'USD', label: 'USD — US dollar ($)' },
  { value: 'EUR', label: 'EUR — Euro (€)' },
  { value: 'GBP', label: 'GBP — British pound (£)' },
  { value: 'AED', label: 'AED — UAE dirham' },
  { value: 'SGD', label: 'SGD — Singapore dollar' },
  { value: 'AUD', label: 'AUD — Australian dollar' },
  { value: 'CAD', label: 'CAD — Canadian dollar' },
];

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

/** Common time zones first, then every IANA zone the browser knows. */
export function timezoneOptions(): SelectOption[] {
  let all: string[] = [];
  try {
    all = Intl.supportedValuesOf('timeZone');
  } catch {
    all = [];
  }
  const rest = all.filter((z) => !COMMON_TIMEZONES.includes(z));
  return [...COMMON_TIMEZONES, ...rest].map((z) => ({ value: z, label: z.replace(/_/g, ' ') }));
}
