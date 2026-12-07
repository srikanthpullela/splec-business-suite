import { differenceInCalendarDays, parseISO } from 'date-fns';
import type { SubscriptionSummary } from '@splec/shared';

export interface SubscriptionDisplay {
  label: string;
  tone: 'default' | 'info' | 'warning' | 'danger' | 'neutral';
  daysLeft: number | null;
}

/** "Professional trial · 12 days left", "Starter plan", "Payment overdue" … */
export function describeSubscription(sub: SubscriptionSummary | null | undefined, now = new Date()): SubscriptionDisplay | null {
  if (!sub) return null;
  if (sub.status === 'TRIALING') {
    const days = sub.trialEndsAt ? Math.max(0, differenceInCalendarDays(parseISO(sub.trialEndsAt), now)) : null;
    const left = days === null ? '' : days === 0 ? ' · ends today' : ` · ${days} ${days === 1 ? 'day' : 'days'} left`;
    return { label: `${sub.planName} trial${left}`, tone: days !== null && days <= 3 ? 'warning' : 'info', daysLeft: days };
  }
  if (sub.status === 'PAST_DUE') return { label: `${sub.planName} · payment overdue`, tone: 'danger', daysLeft: null };
  if (sub.status === 'CANCELLED' || sub.status === 'EXPIRED') {
    return { label: `${sub.planName} · ${sub.status === 'EXPIRED' ? 'expired' : 'cancelled'}`, tone: 'neutral', daysLeft: null };
  }
  return { label: `${sub.planName} plan`, tone: 'default', daysLeft: null };
}
