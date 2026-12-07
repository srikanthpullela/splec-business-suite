import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import {
  ChevronLeft,
  CircleCheck,
  CircleX,
  Download,
  Ellipsis,
  FileText,
  FolderKanban,
  GitBranch,
  Pencil,
  Send,
  Trash,
} from 'lucide-react';
import { TAX_MODE_LABELS, documentPdfFilename, type QuotationDetailDto } from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ErrorState } from '@/components/ui/error-state';
import { PageSpinner } from '@/components/ui/spinner';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatCurrency, formatDate, formatDateTime } from '@/lib/utils';
import {
  useConvertToInvoice,
  useConvertToProject,
  useDeleteQuotation,
  useQuotation,
  useReviseQuotation,
} from './api';
import { downloadFile } from './download';
import { MarkDecisionDialog } from './components/MarkDecisionDialog';
import { QuotationDocument } from './components/QuotationDocument';
import { QuotationStatusBadge } from './components/QuotationStatusBadge';
import { SendQuotationDialog } from './components/SendQuotationDialog';
import { ShareLinkCard } from './components/ShareLinkCard';

type Confirm = 'delete' | 'revise' | 'invoice' | 'project' | null;

function StatusBanner({ q }: { q: QuotationDetailDto }) {
  const by = q.respondedByName ? ` by ${q.respondedByName}` : '';
  const when = q.respondedAt ? ` on ${formatDate(q.respondedAt)}` : '';
  if (q.isSuperseded && q.nextVersion) {
    return (
      <Alert variant="warning" title={`Superseded by version ${q.nextVersion.version}`}>
        A newer version has been sent to the client, so this one can no longer be accepted.{' '}
        <Link to={`/finance/quotations/${q.nextVersion.id}`}>Open {q.nextVersion.number}</Link>
      </Alert>
    );
  }
  switch (q.status) {
    case 'DRAFT':
      return (
        <Alert variant="info" title="Draft">
          Only your team can see this quotation. Send it to share a secure link the client can accept online.
        </Alert>
      );
    case 'SENT':
      return (
        <Alert variant="info" title="Awaiting the client's decision">
          Sent {q.sentAt ? formatDate(q.sentAt) : ''} · valid until {formatDate(q.validUntil)}. Clients accept
          or decline from the link; you can also record a decision they gave you offline.
        </Alert>
      );
    case 'ACCEPTED':
      return (
        <Alert variant="success" title={`Accepted${by}${when}`}>
          Convert it into a draft invoice or a project — client, lines and GST carry over as they are.
        </Alert>
      );
    case 'REJECTED':
      return (
        <Alert variant="danger" title={`Rejected${by}${when}`}>
          {q.rejectionReason ? `Reason: “${q.rejectionReason}”. ` : ''}Revise it to send an updated version.
        </Alert>
      );
    case 'EXPIRED':
      return (
        <Alert variant="warning" title={`Expired on ${formatDate(q.validUntil)}`}>
          The client can no longer accept it. Revise it to send an updated version with a new validity date.
        </Alert>
      );
    case 'CONVERTED':
      return (
        <Alert variant="success" title={q.respondedAt ? `Accepted${by}${when} and converted` : 'Converted'}>
          {q.convertedInvoice ? (
            <>
              Draft invoice created:{' '}
              <Link to={`/finance/invoices/${q.convertedInvoice.id}`}>
                {q.convertedInvoice.number.startsWith('DRAFT-')
                  ? 'open the draft'
                  : q.convertedInvoice.number}
              </Link>
              .
            </>
          ) : (
            'The invoice created from this quotation was deleted — you can convert it again.'
          )}
        </Alert>
      );
  }
}

function Timeline({ q }: { q: QuotationDetailDto }) {
  const events: { at: string; label: string; tone?: 'success' | 'danger' | 'muted' }[] = [
    { at: q.createdAt, label: q.version > 1 ? `Version ${q.version} drafted` : 'Draft created' },
  ];
  if (q.sentAt) events.push({ at: q.sentAt, label: 'Sent to the client' });
  if (q.shareLink?.lastViewedAt)
    events.push({
      at: q.shareLink.lastViewedAt,
      label: `Viewed by the client (${q.shareLink.viewCount}×)`,
      tone: 'muted',
    });
  if (q.respondedAt) {
    const accepted = q.status === 'ACCEPTED' || q.status === 'CONVERTED';
    events.push({
      at: q.respondedAt,
      label: `${accepted ? 'Accepted' : 'Rejected'}${q.respondedByName ? ` by ${q.respondedByName}` : ''}`,
      tone: accepted ? 'success' : 'danger',
    });
  }
  if (q.status === 'EXPIRED')
    events.push({ at: `${q.validUntil}T23:59:59`, label: 'Expired', tone: 'danger' });
  if (q.convertedInvoice)
    events.push({
      at: q.updatedAt,
      label: `Converted to invoice ${q.convertedInvoice.number.startsWith('DRAFT-') ? '(draft)' : q.convertedInvoice.number}`,
      tone: 'success',
    });
  events.sort((a, b) => a.at.localeCompare(b.at));
  return (
    <ol className="relative space-y-4 border-l pl-4 text-sm">
      {events.map((e, i) => (
        <li key={i} className="relative">
          <span
            className={cn(
              'absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-card',
              e.tone === 'success'
                ? 'bg-success'
                : e.tone === 'danger'
                  ? 'bg-destructive'
                  : e.tone === 'muted'
                    ? 'bg-muted-foreground'
                    : 'bg-primary',
            )}
          />
          <div>{e.label}</div>
          <div className="text-xs text-muted-foreground">{formatDateTime(e.at)}</div>
        </li>
      ))}
    </ol>
  );
}

export default function QuotationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { can } = useAuth();
  const q = useQuotation(id);
  const del = useDeleteQuotation();
  const revise = useReviseQuotation();
  const toInvoice = useConvertToInvoice();
  const toProject = useConvertToProject();
  const [sendOpen, setSendOpen] = useState(false);
  const [decision, setDecision] = useState<'ACCEPTED' | 'REJECTED' | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [downloading, setDownloading] = useState(false);
  const quote = q.data;
  useBreadcrumb(quote?.number ?? null);

  const canSend = can('quotations.send');
  const sendable = !!quote && (quote.status === 'DRAFT' || quote.status === 'SENT') && !quote.isSuperseded;

  // "Save & send" from the editor lands here with ?send=1.
  useEffect(() => {
    if (sp.get('send') !== '1' || !quote) return;
    if (sendable && canSend) setSendOpen(true);
    setSp(
      (p) => {
        p.delete('send');
        return p;
      },
      { replace: true },
    );
  }, [sp, setSp, quote, sendable, canSend]);

  if (q.isLoading) return <PageSpinner />;
  if (q.isError || !quote) return <ErrorState error={q.error} onRetry={q.refetch} />;

  const status = quote.status;
  const awaiting = status === 'SENT' && !quote.isSuperseded;
  const decided = status === 'ACCEPTED' || status === 'CONVERTED';
  const canInvoice = canSend && can('invoices.create');
  const canProject = canSend && can('projects.create');
  const invoiceable = !quote.convertedInvoice && (decided || awaiting);
  const projectable = !quote.project && (decided || awaiting);
  const revisable =
    status !== 'DRAFT' && status !== 'CONVERTED' && !quote.nextVersion && can('quotations.create');
  const force = status === 'SENT';

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadFile(`/quotations/${quote.id}/pdf`, documentPdfFilename(quote.number));
    } catch (e) {
      toast.error("Couldn't download the PDF", { description: apiErrorMessage(e) });
    } finally {
      setDownloading(false);
    }
  };

  const run = <T,>(p: Promise<T>, fail: string) =>
    p.catch((e) => {
      toast.error(fail, { description: apiErrorMessage(e) });
      throw e;
    });

  const convertInvoice = () =>
    run(toInvoice.mutateAsync({ id: quote.id, force }), "Couldn't convert to an invoice").then((r) => {
      toast.success(r.created ? 'Draft invoice created' : 'Already converted', {
        description: r.created ? 'Review it and issue when ready.' : 'Opening the existing invoice.',
      });
      navigate(`/finance/invoices/${r.invoice.id}`);
    });

  const convertProject = () =>
    run(toProject.mutateAsync({ id: quote.id, force }), "Couldn't create the project").then((r) => {
      toast.success(r.created ? `Project ${r.project.code} created` : 'Already linked to a project');
      navigate(`/projects/${r.project.id}`);
    });

  const primaryActions = (
    <>
      {status === 'DRAFT' && can('quotations.update') && (
        <Button variant="outline" asChild>
          <Link to={`/finance/quotations/${quote.id}/edit`}>
            <Pencil className="size-4" /> Edit
          </Link>
        </Button>
      )}
      {awaiting && canSend && (
        <>
          <Button variant="outline" onClick={() => setDecision('REJECTED')}>
            <CircleX className="size-4" /> Mark rejected
          </Button>
          <Button variant="outline" onClick={() => setDecision('ACCEPTED')}>
            <CircleCheck className="size-4" /> Mark accepted
          </Button>
        </>
      )}
      {decided && quote.convertedInvoice && (
        <Button variant="outline" asChild>
          <Link to={`/finance/invoices/${quote.convertedInvoice.id}`}>
            <FileText className="size-4" /> View invoice
          </Link>
        </Button>
      )}
      {decided && quote.project && (
        <Button variant="outline" asChild>
          <Link to={`/projects/${quote.project.id}`}>
            <FolderKanban className="size-4" /> View project
          </Link>
        </Button>
      )}
      {decided && invoiceable && canInvoice && (
        <Button onClick={() => setConfirm('invoice')}>
          <FileText className="size-4" /> Convert to invoice
        </Button>
      )}
      {decided && projectable && canProject && (
        <Button
          variant={invoiceable && canInvoice ? 'outline' : 'default'}
          onClick={() => setConfirm('project')}
        >
          <FolderKanban className="size-4" /> Convert to project
        </Button>
      )}
      {sendable && canSend && (
        <Button variant={status === 'DRAFT' ? 'default' : 'outline'} onClick={() => setSendOpen(true)}>
          <Send className="size-4" /> {status === 'DRAFT' ? 'Send' : 'Send again'}
        </Button>
      )}
      <Button variant="outline" onClick={downloadPdf} loading={downloading}>
        <Download className="size-4" /> PDF
      </Button>
    </>
  );

  const moreItems = [
    revisable && (
      <DropdownMenuItem key="revise" onSelect={() => setConfirm('revise')}>
        <GitBranch /> Revise (new version)
      </DropdownMenuItem>
    ),
    awaiting && invoiceable && canInvoice && (
      <DropdownMenuItem key="force-invoice" onSelect={() => setConfirm('invoice')}>
        <FileText /> Convert to invoice anyway
      </DropdownMenuItem>
    ),
    awaiting && projectable && canProject && (
      <DropdownMenuItem key="force-project" onSelect={() => setConfirm('project')}>
        <FolderKanban /> Convert to project anyway
      </DropdownMenuItem>
    ),
    status === 'DRAFT' &&
      can('quotations.delete') && [
        <DropdownMenuSeparator key="sep" />,
        <DropdownMenuItem key="delete" destructive onSelect={() => setConfirm('delete')}>
          <Trash /> Delete draft
        </DropdownMenuItem>,
      ],
  ].filter(Boolean);

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="icon-sm" asChild aria-label="Back to quotations">
            <Link to="/finance/quotations">
              <ChevronLeft className="size-4" />
            </Link>
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-semibold tracking-tight">{quote.number}</h1>
              <QuotationStatusBadge status={status} />
              {quote.isSuperseded && <Badge variant="outline">Superseded</Badge>}
            </div>
            <p className="truncate text-sm text-muted-foreground">
              {quote.title} · {quote.clientName}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {primaryActions}
          {moreItems.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More actions">
                  <Ellipsis className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">{moreItems}</DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="mb-4">
        <StatusBanner q={quote} />
      </div>

      <div className="grid gap-6 2xl:grid-cols-[1fr_320px]">
        <QuotationDocument doc={quote} />

        <div className="space-y-6">
          <ShareLinkCard quotation={quote} canShare={canSend} />

          <Card>
            <CardHeader>
              <CardTitle>Versions</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <ul className="divide-y rounded-lg border">
                {quote.versions.map((v) => {
                  const current = v.id === quote.id;
                  return (
                    <li key={v.id}>
                      <Link
                        to={`/finance/quotations/${v.id}`}
                        aria-current={current ? 'page' : undefined}
                        className={cn(
                          'flex items-center justify-between gap-2 p-3 transition-colors hover:bg-accent',
                          current && 'bg-subtle',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="font-medium">
                            v{v.version}
                            {current && (
                              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                (this version)
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {formatCurrency(v.total, quote.currency)} ·{' '}
                            {v.sentAt ? `sent ${formatDate(v.sentAt)}` : `drafted ${formatDate(v.createdAt)}`}
                          </div>
                        </div>
                        <QuotationStatusBadge status={v.status} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {quote.nextVersion && !quote.isSuperseded && (
                <p className="mt-2 text-xs text-muted-foreground">
                  A revised draft (v{quote.nextVersion.version}) exists — this version stays valid for the
                  client until the revision is sent.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Client</dt>
                <dd className="truncate text-right">
                  {can('clients.view') ? (
                    <Link className="hover:underline" to={`/crm/clients/${quote.client.id}`}>
                      {quote.client.name}
                    </Link>
                  ) : (
                    quote.client.name
                  )}
                </dd>
                {quote.lead && (
                  <>
                    <dt className="text-muted-foreground">Lead</dt>
                    <dd className="truncate text-right">
                      {can('leads.view') ? (
                        <Link className="hover:underline" to={`/crm/leads/${quote.lead.id}`}>
                          {quote.lead.title}
                        </Link>
                      ) : (
                        quote.lead.title
                      )}
                    </dd>
                  </>
                )}
                {quote.project && (
                  <>
                    <dt className="text-muted-foreground">Project</dt>
                    <dd className="truncate text-right">
                      <Link className="hover:underline" to={`/projects/${quote.project.id}`}>
                        {quote.project.code} · {quote.project.name}
                      </Link>
                    </dd>
                  </>
                )}
                {quote.convertedInvoice && (
                  <>
                    <dt className="text-muted-foreground">Invoice</dt>
                    <dd className="truncate text-right">
                      <Link className="hover:underline" to={`/finance/invoices/${quote.convertedInvoice.id}`}>
                        {quote.convertedInvoice.number.startsWith('DRAFT-')
                          ? 'Draft invoice'
                          : quote.convertedInvoice.number}
                      </Link>
                    </dd>
                  </>
                )}
                <dt className="text-muted-foreground">Tax</dt>
                <dd className="text-right">{TAX_MODE_LABELS[quote.taxMode]}</dd>
                <dt className="text-muted-foreground">Created by</dt>
                <dd className="truncate text-right">{quote.createdBy?.name ?? '—'}</dd>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Activity</CardTitle>
            </CardHeader>
            <CardContent>
              <Timeline q={quote} />
            </CardContent>
          </Card>
        </div>
      </div>

      <SendQuotationDialog quotation={quote} open={sendOpen} onOpenChange={setSendOpen} />
      <MarkDecisionDialog
        quotation={quote}
        decision={decision}
        onOpenChange={(o) => !o && setDecision(null)}
      />
      <ConfirmDialog
        open={confirm === 'invoice'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={force ? 'Convert to an invoice before acceptance?' : 'Convert to a draft invoice?'}
        description={`${force ? "The client hasn't accepted this quotation yet. " : ''}Creates a draft invoice for ${quote.client.name} with the same ${quote.items.length} line${quote.items.length === 1 ? '' : 's'} and tax treatment — total ${formatCurrency(quote.total, quote.currency)}. You can review it before issuing.`}
        confirmLabel="Create draft invoice"
        onConfirm={convertInvoice}
      />
      <ConfirmDialog
        open={confirm === 'project'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={force ? 'Create a project before acceptance?' : 'Convert to a project?'}
        description={`${force ? "The client hasn't accepted this quotation yet. " : ''}Creates a fixed-price project “${quote.title}” for ${quote.client.name} with a contract value of ${formatCurrency(quote.taxableAmount, quote.currency)} (before tax). You'll be its project manager.`}
        confirmLabel="Create project"
        onConfirm={convertProject}
      />
      <ConfirmDialog
        open={confirm === 'revise'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Revise ${quote.number}?`}
        description="Creates the next version as an editable draft with the same lines and terms. This version keeps its status until the new one is sent."
        confirmLabel="Create new version"
        onConfirm={() =>
          run(revise.mutateAsync(quote.id), "Couldn't create a new version").then((v) => {
            toast.success(`${v.number} created`);
            navigate(`/finance/quotations/${v.id}/edit`);
          })
        }
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this draft?"
        description="The draft is removed from your quotations. Its number stays reserved so the sequence has no silent reuse."
        confirmLabel="Delete draft"
        destructive
        onConfirm={() =>
          run(del.mutateAsync(quote.id), "Couldn't delete the draft").then(() => {
            toast.success('Draft deleted');
            navigate('/finance/quotations');
          })
        }
      />
    </>
  );
}
