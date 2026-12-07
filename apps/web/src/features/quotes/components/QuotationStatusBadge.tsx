import type { QuotationStatus } from '@splec/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';

export const QUOTATION_STATUS_LABELS: Record<QuotationStatus, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
  CONVERTED: 'Converted',
};

const VARIANTS: Record<QuotationStatus, BadgeVariant> = {
  DRAFT: 'neutral',
  SENT: 'info',
  ACCEPTED: 'success',
  REJECTED: 'danger',
  EXPIRED: 'warning',
  CONVERTED: 'default',
};

export function QuotationStatusBadge({ status, className }: { status: QuotationStatus; className?: string }) {
  return (
    <Badge variant={VARIANTS[status]} dot className={className}>
      {QUOTATION_STATUS_LABELS[status]}
    </Badge>
  );
}
