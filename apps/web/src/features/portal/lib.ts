import { createContext, useContext, useEffect } from 'react';
import type { InvoiceStatus, PortalMeDto, PortalProjectStatus, PortalTaskStatus, TaskType } from '@splec/shared';
import type { BadgeVariant } from '@/components/ui/badge';

// ───────────────────────────── Portal context ─────────────────────────────

export const PortalContext = createContext<PortalMeDto | null>(null);

/** The signed-in client's portal profile (client, company branding, counts). Only inside the portal shell. */
export function usePortal(): PortalMeDto {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error('usePortal must be used inside the client portal');
  return ctx;
}

/** Sets `document.title` to "<page> · <company> client portal". */
export function usePortalTitle(page: string | null | undefined) {
  const ctx = useContext(PortalContext);
  const company = ctx?.company.name;
  useEffect(() => {
    const base = company ? `${company} client portal` : 'Client portal';
    document.title = page ? `${page} · ${base}` : base;
  }, [page, company]);
}

// ───────────────────────────── Status presentation ─────────────────────────────

export const PORTAL_STATUS_VARIANTS: Record<PortalProjectStatus | PortalTaskStatus, BadgeVariant> = {
  PLANNING: 'info',
  IN_PROGRESS: 'default',
  ON_HOLD: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
  TODO: 'neutral',
  IN_REVIEW: 'info',
  DONE: 'success',
};

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  TASK: 'Task',
  BUG: 'Fix',
  STORY: 'Feature',
  EPIC: 'Initiative',
  FEATURE: 'Feature',
  IMPROVEMENT: 'Improvement',
  SUPPORT: 'Request',
};

/** Client-facing invoice status: unpaid past-due invoices read as Overdue even before the nightly sweep. */
export function invoiceStatus(inv: { status: InvoiceStatus; isOverdue: boolean }): { label: string; variant: BadgeVariant; status: InvoiceStatus } {
  const status = inv.isOverdue && inv.status !== 'PAID' ? 'OVERDUE' : inv.status;
  switch (status) {
    case 'PAID':
      return { status, label: 'Paid', variant: 'success' };
    case 'PARTIALLY_PAID':
      return { status, label: 'Partially paid', variant: 'warning' };
    case 'OVERDUE':
      return { status, label: 'Overdue', variant: 'danger' };
    case 'CANCELLED':
      return { status, label: 'Cancelled', variant: 'neutral' };
    default:
      return { status, label: 'Due', variant: 'info' };
  }
}

// ───────────────────────────── Links ─────────────────────────────

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * Maps a notification link to a portal route. Portal links pass through; links into the team app are
 * translated when there is a portal equivalent, otherwise dropped (clients can't open team pages).
 */
export function toPortalLink(link: string | null | undefined): string | null {
  if (!link) return null;
  if (link === '/portal' || link.startsWith('/portal/') || link.startsWith('/portal?')) return link;
  const task = new RegExp(`^/tasks\\?task=(${UUID})$`, 'i').exec(link);
  if (task) return `/portal/tasks/${task[1]}`;
  const project = new RegExp(`^/projects/(${UUID})$`, 'i').exec(link);
  if (project) return `/portal/projects/${project[1]}`;
  const invoice = new RegExp(`^/finance/invoices/(${UUID})$`, 'i').exec(link);
  if (invoice) return `/portal/invoices/${invoice[1]}`;
  const quote = new RegExp(`^/finance/quotations/(${UUID})$`, 'i').exec(link);
  if (quote) return `/portal/quotes/${quote[1]}`;
  return null;
}

/** Only absolute http(s) URLs are opened for payments. */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// ───────────────────────────── Brand colours ─────────────────────────────

type Rgb = [number, number, number];

export function parseHex(hex: string | null | undefined): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex?.trim() ?? '');
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.replace(/./g, (c) => c + c) : m[1]!;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const toHex = (rgb: Rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

function luminance([r, g, b]: Rgb): number {
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [17, 17, 27];

/**
 * Theme colours derived from a company brand colour: `primary` keeps at least 3:1 contrast against the
 * page background (darkened on light pages, lightened on dark ones) and `foreground` is the more readable
 * of white / ink on top of it.
 */
export function brandPalette(hex: string | null | undefined, mode: 'light' | 'dark'): { primary: string; foreground: string } | null {
  const base = parseHex(hex);
  if (!base) return null;
  const page: Rgb = mode === 'dark' ? [17, 17, 24] : WHITE;
  const toward: Rgb = mode === 'dark' ? WHITE : [0, 0, 0];
  let color = base;
  for (let step = 1; step <= 8 && contrastRatio(color, page) < 3; step++) color = mix(base, toward, step * 0.1);
  const foreground = contrastRatio(color, WHITE) >= contrastRatio(color, INK) ? '#ffffff' : toHex(INK);
  return { primary: toHex(color), foreground };
}
