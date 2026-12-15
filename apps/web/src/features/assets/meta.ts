import { Armchair, Car, KeyRound, Keyboard, Laptop, Monitor, Package, PcCase, Router, Smartphone, Tablet, type LucideIcon } from 'lucide-react';
import { ASSET_WARRANTY_WARNING_DAYS, type AssetCategory, type AssetManualStatus } from '@splec/shared';

const DAY_MS = 86_400_000;

export const CATEGORY_ICONS: Record<AssetCategory, LucideIcon> = {
  LAPTOP: Laptop,
  DESKTOP: PcCase,
  MONITOR: Monitor,
  PHONE: Smartphone,
  TABLET: Tablet,
  ACCESSORY: Keyboard,
  NETWORKING: Router,
  FURNITURE: Armchair,
  SOFTWARE_LICENSE: KeyRound,
  VEHICLE: Car,
  OTHER: Package,
};

/** Where an asset goes when it comes back, in words people use. */
export const RETURN_STATUS_LABELS: Record<AssetManualStatus, string> = {
  IN_STOCK: 'Back in stock, ready for someone else',
  IN_REPAIR: 'Sent for repair',
  RETIRED: 'Retired (no longer used)',
  LOST: 'Lost or stolen',
};

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Warranty wording and tone for a `YYYY-MM-DD` end date, relative to `today`. */
export function warrantyInfo(until: string | null, today: string): { tone: 'ok' | 'soon' | 'over'; text: string } | null {
  if (!until) return null;
  const days = daysBetween(today, until);
  if (days < 0) return { tone: 'over', text: 'Warranty over' };
  if (days <= ASSET_WARRANTY_WARNING_DAYS) return { tone: 'soon', text: days === 0 ? 'Warranty ends today' : `Warranty ends in ${days} ${days === 1 ? 'day' : 'days'}` };
  return { tone: 'ok', text: 'Under warranty' };
}

/** "3 days", "5 months", "1 year 2 months" between two dates; empty when less than a day. */
export function durationText(from: string, to: string): string {
  const days = Math.max(0, daysBetween(from, to));
  if (days < 1) return '';
  if (days < 31) return `${days} ${days === 1 ? 'day' : 'days'}`;
  const months = Math.round(days / 30.44);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'}`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return `${years} ${years === 1 ? 'year' : 'years'}${rest ? ` ${rest} ${rest === 1 ? 'month' : 'months'}` : ''}`;
}
