import type { QuotationStatus } from '@splec/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';

const QUOTE_STATUS: Record<QuotationStatus, { label: string; variant: BadgeVariant }> = {
  DRAFT: { label: 'Draft', variant: 'neutral' },
  SENT: { label: 'Awaiting your decision', variant: 'warning' },
  ACCEPTED: { label: 'Accepted', variant: 'success' },
  REJECTED: { label: 'Declined', variant: 'danger' },
  EXPIRED: { label: 'Expired', variant: 'neutral' },
  CONVERTED: { label: 'Accepted · invoiced', variant: 'success' },
};

/** Client wording for quotation statuses (a sent quote that can no longer be answered reads as "Sent"). */
export function QuoteStatusBadge({ status, canRespond }: { status: QuotationStatus; canRespond?: boolean }) {
  const s = status === 'SENT' && canRespond === false ? { label: 'Sent', variant: 'info' as const } : QUOTE_STATUS[status];
  return (
    <Badge variant={s.variant} dot>
      {s.label}
    </Badge>
  );
}
