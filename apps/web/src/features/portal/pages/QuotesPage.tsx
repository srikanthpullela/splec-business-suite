import { useNavigate } from 'react-router';
import { FileSignature } from 'lucide-react';
import type { ClientQuotationSummaryDto } from '@splec/shared';
import { formatCurrency, formatDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { usePortalQuotes } from '../api';
import { PortalPageHeader } from '../components/primitives';
import { QuoteStatusBadge } from '../components/QuoteStatusBadge';
import { usePortal, usePortalTitle } from '../lib';

export default function QuotesPage() {
  const me = usePortal();
  usePortalTitle('Quotes');
  const navigate = useNavigate();
  const q = usePortalQuotes();
  const rows = [...(q.data ?? [])].sort((a, b) => Number(b.canRespond) - Number(a.canRespond) || b.issueDate.localeCompare(a.issueDate));

  return (
    <>
      <PortalPageHeader title="Quotes" description={`Proposals and quotations from ${me.company.name}. Review the details and accept or decline online.`} />
      <Card>
        <CardContent className="px-0 pb-0 pt-2 sm:px-5 sm:pb-5 sm:pt-5">
          <DataTable<ClientQuotationSummaryDto>
            label="Quotes"
            data={rows}
            loading={q.isLoading}
            error={q.error}
            onRetry={() => void q.refetch()}
            getRowId={(r) => r.id}
            onRowClick={(r) => navigate(`/portal/quotes/${r.id}`)}
            emptyState={<EmptyState icon={FileSignature} title="No quotes yet" description="Quotations we send you will appear here for review." compact />}
            columns={[
              {
                id: 'title',
                header: 'Quote',
                cell: (r) => (
                  <div className="min-w-0">
                    <p className="truncate font-medium">{r.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {r.number}
                      {r.version > 1 ? ` · version ${r.version}` : ''}
                    </p>
                  </div>
                ),
              },
              { id: 'issued', header: 'Issued', hideOnMobile: true, cell: (r) => formatDate(r.issueDate) },
              { id: 'valid', header: 'Valid until', hideOnMobile: true, cell: (r) => formatDate(r.validUntil) },
              { id: 'total', header: 'Total', align: 'right', cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total, r.currency)}</span> },
              { id: 'status', header: 'Status', cell: (r) => <QuoteStatusBadge status={r.status} canRespond={r.canRespond} /> },
              {
                id: 'action',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                hideOnMobile: true,
                cell: (r) => (
                  <Button size="sm" variant={r.canRespond ? 'default' : 'outline'}>
                    {r.canRespond ? 'Review & respond' : 'View'}
                  </Button>
                ),
              },
            ]}
          />
        </CardContent>
      </Card>
    </>
  );
}
