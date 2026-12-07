import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ArrowLeft, Building2, FilePen, FolderKanban, Mail, MoreHorizontal, Pencil, Phone, Plus, Receipt, Star, Trash2, User, Wallet } from 'lucide-react';
import { enumLabel, type ClientContactDto, type ClientDetailDto } from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatDate, formatNumber } from '@/lib/utils';
import {
  useAddClientActivity,
  useClient,
  useClientActivities,
  useClientContacts,
  useClientInvoices,
  useClientProjects,
  useDeleteClient,
  useDeleteContact,
} from './api';
import { ActivityComposer, ActivityTimeline } from './components/ActivityTimeline';
import { ClientFormDialog } from './components/ClientFormDialog';
import { ContactDialog } from './components/ContactDialog';
import { MemberChip } from './components/shared';
import { ClientPortalAccessCard } from './slots/ClientPortalAccessCard';

const TABS = ['overview', 'contacts', 'projects', 'invoices', 'activity'] as const;
type Tab = (typeof TABS)[number];

export default function ClientDetailPage() {
  const { id = '' } = useParams();
  const client = useClient(id);
  useBreadcrumb(client.data?.name);

  if (client.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }
  if (client.error || !client.data) return <ErrorState error={client.error} onRetry={() => client.refetch()} />;
  return <ClientDetail client={client.data} />;
}

function ClientDetail({ client }: { client: ClientDetailDto }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(sp.get('tab') ?? '') ? (sp.get('tab') as Tab) : 'overview';
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const remove = useDeleteClient();
  const canUpdate = can('clients.update');

  const setTab = (t: string) =>
    setSp(
      (p) => {
        if (t === 'overview') p.delete('tab');
        else p.set('tab', t);
        return p;
      },
      { replace: true },
    );

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={
          <Link to="/crm/clients" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Clients
          </Link>
        }
        title={client.name}
        meta={<StatusBadge status={client.status} />}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              {client.type === 'COMPANY' ? <Building2 className="size-3.5" /> : <User className="size-3.5" />} {enumLabel(client.type)}
            </span>
            {client.gstin && <span>GSTIN {client.gstin}</span>}
            {client.source && <span>Source: {enumLabel(client.source)}</span>}
          </span>
        }
        actions={
          (canUpdate || can('clients.delete') || can('quotations.create')) && (
            <>
              {can('quotations.create') && (
                <Button variant="outline" asChild>
                  <Link to={`/finance/quotations/new?clientId=${client.id}`}>
                    <FilePen /> New proposal
                  </Link>
                </Button>
              )}
              {canUpdate && (
                <Button variant="outline" onClick={() => setEditOpen(true)}>
                  <Pencil /> Edit
                </Button>
              )}
              {can('clients.delete') && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" aria-label="More actions">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {client.convertedFromLeadId && (
                      <>
                        <DropdownMenuItem onSelect={() => navigate(`/crm/leads/${client.convertedFromLeadId}`)}>View original lead</DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteOpen(true)}>
                      <Trash2 /> Delete client
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          )
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total invoiced" icon={Receipt} value={formatCurrency(client.stats.totalInvoiced, client.currency)} />
        <StatCard label="Total paid" icon={Wallet} value={formatCurrency(client.stats.totalPaid, client.currency)} />
        <StatCard
          label="Outstanding"
          icon={Receipt}
          value={formatCurrency(client.stats.outstanding, client.currency)}
          hint={client.counts.openInvoices ? `${client.counts.openInvoices} open invoice${client.counts.openInvoices === 1 ? '' : 's'}` : 'Nothing due'}
        />
        <StatCard label="Projects" icon={FolderKanban} value={formatNumber(client.stats.projects)} />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="underline">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="contacts">Contacts ({client.counts.contacts})</TabsTrigger>
          <TabsTrigger value="projects">Projects</TabsTrigger>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="pt-4">
          <Overview client={client} />
          <ClientPortalAccessCard clientId={client.id} clientName={client.name} />
        </TabsContent>
        <TabsContent value="contacts" className="pt-4">
          <Contacts clientId={client.id} canEdit={canUpdate} />
        </TabsContent>
        <TabsContent value="projects" className="pt-4">
          <Projects clientId={client.id} active={tab === 'projects'} />
        </TabsContent>
        <TabsContent value="invoices" className="pt-4">
          <Invoices clientId={client.id} active={tab === 'invoices'} />
        </TabsContent>
        <TabsContent value="activity" className="pt-4">
          <Activity clientId={client.id} canEdit={canUpdate} />
        </TabsContent>
      </Tabs>

      {canUpdate && <ClientFormDialog open={editOpen} onOpenChange={setEditOpen} client={client} />}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        destructive
        title={`Delete ${client.name}?`}
        description="Clients with invoices can’t be deleted — mark them inactive instead."
        confirmLabel="Delete client"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(client.id);
            toast.success('Client deleted');
            navigate('/crm/clients');
          } catch (e) {
            toast.error("Couldn't delete client", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right">{children}</dd>
    </div>
  );
}

function Overview({ client }: { client: ClientDetailDto }) {
  const address = [client.addressLine1, client.addressLine2, [client.city, client.postalCode].filter(Boolean).join(' '), client.state, client.country]
    .filter(Boolean)
    .join(', ');
  const pc = client.primaryContact;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-8 text-sm sm:grid-cols-2">
            <Row label="Email">{client.email ? <a className="text-primary hover:underline" href={`mailto:${client.email}`}>{client.email}</a> : '—'}</Row>
            <Row label="Phone">{client.phone ?? '—'}</Row>
            <Row label="Website">
              {client.website ? (
                <a className="text-primary hover:underline" href={/^https?:\/\//.test(client.website) ? client.website : `https://${client.website}`} target="_blank" rel="noreferrer noopener">
                  {client.website}
                </a>
              ) : (
                '—'
              )}
            </Row>
            <Row label="Industry">{client.industry ?? '—'}</Row>
            <Row label="GSTIN">{client.gstin ?? '—'}</Row>
            <Row label="PAN">{client.pan ?? '—'}</Row>
            <Row label="State code">{client.stateCode ?? '—'}</Row>
            <Row label="Currency">{client.currency}</Row>
            <Row label="Payment terms">{client.paymentTermsDays} days</Row>
            <Row label="Owner">
              <MemberChip member={client.owner} empty="—" />
            </Row>
            <Row label="Client since">{formatDate(client.createdAt)}</Row>
            <Row label="Address">{address || '—'}</Row>
          </dl>
          {client.notes && (
            <div className="mt-4 rounded-lg bg-subtle p-3 text-sm">
              <p className="mb-1 text-xs font-medium text-muted-foreground">Notes</p>
              <p className="whitespace-pre-wrap">{client.notes}</p>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Primary contact</CardTitle>
        </CardHeader>
        <CardContent>
          {pc ? (
            <div className="space-y-2 text-sm">
              <p className="font-medium">{pc.name}</p>
              {pc.designation && <p className="text-muted-foreground">{pc.designation}</p>}
              {pc.email && (
                <a href={`mailto:${pc.email}`} className="flex items-center gap-1.5 text-primary hover:underline">
                  <Mail className="size-3.5" /> {pc.email}
                </a>
              )}
              {pc.phone && (
                <a href={`tel:${pc.phone}`} className="flex items-center gap-1.5 text-primary hover:underline">
                  <Phone className="size-3.5" /> {pc.phone}
                </a>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No contacts yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Contacts({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const contacts = useClientContacts(clientId);
  const remove = useDeleteContact(clientId);
  const [editing, setEditing] = useState<ClientContactDto | null | undefined>(undefined);
  const [toDelete, setToDelete] = useState<ClientContactDto | null>(null);
  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing(null)}>
            <Plus /> Add contact
          </Button>
        </div>
      )}
      <DataTable<ClientContactDto>
        label="Contacts"
        data={contacts.data}
        loading={contacts.isLoading}
        error={contacts.error}
        onRetry={() => contacts.refetch()}
        getRowId={(c) => c.id}
        skeletonRows={3}
        emptyState={<EmptyState compact icon={User} title="No contacts yet" description="Add the people you work with at this client." />}
        columns={[
          {
            id: 'name',
            header: 'Name',
            cell: (c) => (
              <div className="flex items-center gap-2">
                <span className="font-medium">{c.name}</span>
                {c.isPrimary && (
                  <Badge variant="primary">
                    <Star /> Primary
                  </Badge>
                )}
              </div>
            ),
          },
          { id: 'designation', header: 'Designation', hideOnMobile: true, cell: (c) => c.designation ?? '—' },
          { id: 'email', header: 'Email', cell: (c) => (c.email ? <a className="text-primary hover:underline" href={`mailto:${c.email}`}>{c.email}</a> : '—') },
          { id: 'phone', header: 'Phone', hideOnMobile: true, cell: (c) => c.phone ?? '—' },
          ...(canEdit
            ? [
                {
                  id: 'actions',
                  header: <span className="sr-only">Actions</span>,
                  align: 'right' as const,
                  cell: (c: ClientContactDto) => (
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>
                        <Pencil />
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label={`Delete ${c.name}`} onClick={() => setToDelete(c)}>
                        <Trash2 />
                      </Button>
                    </div>
                  ),
                },
              ]
            : []),
        ]}
      />
      {canEdit && <ContactDialog clientId={clientId} open={editing !== undefined} onOpenChange={(o) => !o && setEditing(undefined)} contact={editing} />}
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        destructive
        title={`Remove ${toDelete?.name}?`}
        confirmLabel="Remove contact"
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await remove.mutateAsync(toDelete.id);
            toast.success('Contact removed');
          } catch (e) {
            toast.error("Couldn't remove contact", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
    </div>
  );
}

function Projects({ clientId, active }: { clientId: string; active: boolean }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const allowed = can('projects.view_all', 'projects.view_assigned');
  const projects = useClientProjects(clientId, active && allowed);
  if (!allowed) return <EmptyState compact icon={FolderKanban} title="No access to projects" description="You don’t have permission to view projects." />;
  return (
    <DataTable
      label="Projects"
      data={projects.data?.items}
      loading={projects.isLoading}
      error={projects.error ? new Error(`Projects couldn’t be loaded: ${apiErrorMessage(projects.error)}`) : undefined}
      onRetry={() => projects.refetch()}
      getRowId={(p) => p.id}
      onRowClick={(p) => navigate(`/projects/${p.id}`)}
      skeletonRows={3}
      emptyState={<EmptyState compact icon={FolderKanban} title="No projects yet" description="Projects created for this client will show up here." />}
      columns={[
        {
          id: 'name',
          header: 'Project',
          cell: (p) => (
            <div className="min-w-0">
              <p className="truncate font-medium">{p.name}</p>
              {p.code && <p className="text-xs text-muted-foreground">{p.code}</p>}
            </div>
          ),
        },
        { id: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
        { id: 'dueDate', header: 'Due', hideOnMobile: true, cell: (p) => formatDate(p.dueDate) },
        { id: 'value', header: 'Contract value', align: 'right', hideOnMobile: true, cell: (p) => (p.contractValue ? formatCurrency(p.contractValue, p.currency) : '—') },
      ]}
    />
  );
}

function Invoices({ clientId, active }: { clientId: string; active: boolean }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const allowed = can('invoices.view');
  const invoices = useClientInvoices(clientId, active && allowed);
  if (!allowed) return <EmptyState compact icon={Receipt} title="No access to invoices" description="You don’t have permission to view invoices." />;
  return (
    <DataTable
      label="Invoices"
      data={invoices.data?.items}
      loading={invoices.isLoading}
      error={invoices.error ? new Error(`Invoices couldn’t be loaded: ${apiErrorMessage(invoices.error)}`) : undefined}
      onRetry={() => invoices.refetch()}
      getRowId={(i) => i.id}
      onRowClick={(i) => navigate(`/finance/invoices/${i.id}`)}
      skeletonRows={3}
      emptyState={<EmptyState compact icon={Receipt} title="No invoices yet" description="Invoices raised for this client will show up here." />}
      columns={[
        { id: 'number', header: 'Invoice', cell: (i) => <span className="font-medium">{i.number}</span> },
        { id: 'status', header: 'Status', cell: (i) => <StatusBadge status={i.isOverdue && i.status !== 'OVERDUE' ? 'OVERDUE' : i.status} /> },
        { id: 'issueDate', header: 'Issued', hideOnMobile: true, cell: (i) => formatDate(i.issueDate) },
        { id: 'dueDate', header: 'Due', hideOnMobile: true, cell: (i) => formatDate(i.dueDate) },
        { id: 'total', header: 'Total', align: 'right', cell: (i) => formatCurrency(i.total, i.currency) },
        { id: 'balanceDue', header: 'Balance', align: 'right', cell: (i) => formatCurrency(i.balanceDue, i.currency) },
      ]}
    />
  );
}

function Activity({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const activities = useClientActivities(clientId);
  const add = useAddClientActivity(clientId);
  return (
    <div className="max-w-3xl space-y-4">
      {canEdit && <ActivityComposer onSubmit={(input) => add.mutateAsync(input)} />}
      <ActivityTimeline query={activities} />
    </div>
  );
}
