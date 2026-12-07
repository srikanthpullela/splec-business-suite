import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { ArrowLeft, Building2, CalendarClock, CircleCheck, Mail, MoreHorizontal, Pencil, Phone, Trash2, XCircle } from 'lucide-react';
import { enumLabel, type LeadDetailDto } from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatCurrency, formatDate, formatDateTime, formatRelative } from '@/lib/utils';
import { useAddLeadActivity, useDeleteLead, useLead, useLeadActivities, useMoveLead, usePipelineStages } from './api';
import { ActivityComposer, ActivityTimeline } from './components/ActivityTimeline';
import { ConvertLeadDialog } from './components/ConvertLeadDialog';
import { LeadFormDialog } from './components/LeadFormDialog';
import { LostReasonDialog } from './components/LostReasonDialog';
import { MemberChip, StageBadge, followUpState } from './components/shared';

export default function LeadDetailPage() {
  const { id = '' } = useParams();
  const lead = useLead(id);
  useBreadcrumb(lead.data?.title);

  if (lead.isLoading) return <DetailSkeleton />;
  if (lead.error || !lead.data) return <ErrorState error={lead.error} onRetry={() => lead.refetch()} />;
  return <LeadDetail lead={lead.data} />;
}

function LeadDetail({ lead }: { lead: LeadDetailDto }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canUpdate = can('leads.update');
  const stages = usePipelineStages();
  const activities = useLeadActivities(lead.id);
  const addActivity = useAddLeadActivity(lead.id);
  const move = useMoveLead();
  const remove = useDeleteLead();
  const [editOpen, setEditOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [lostStageId, setLostStageId] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const stageList = stages.data ?? [];
  const lostStage = stageList.find((s) => s.type === 'LOST');
  const isOpen = lead.stage.type === 'OPEN';
  const fu = isOpen ? followUpState(lead.followUpAt) : null;

  const moveTo = async (stageId: string, lostReason?: string) => {
    try {
      await move.mutateAsync({ id: lead.id, stageId, lostReason });
      toast.success('Stage updated');
    } catch (e) {
      toast.error("Couldn't move lead", { description: apiErrorMessage(e) });
      throw e;
    }
  };

  const onStageSelect = (stageId: string) => {
    if (stageId === lead.stageId) return;
    const target = stageList.find((s) => s.id === stageId);
    if (target?.type === 'LOST') setLostStageId(stageId);
    else void moveTo(stageId).catch(() => undefined);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={
          <Link to="/crm/leads" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Leads
          </Link>
        }
        title={lead.title}
        meta={<StageBadge stage={lead.stage} />}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{lead.companyName ? `${lead.contactName} · ${lead.companyName}` : lead.contactName}</span>
            <span className="text-muted-foreground">Created {formatRelative(lead.createdAt)}</span>
          </span>
        }
        actions={
          canUpdate && (
            <>
              <div className="w-44">
                <Select
                  aria-label="Move to stage"
                  value={lead.stageId}
                  disabled={move.isPending || !stageList.length}
                  onChange={(e) => onStageSelect(e.target.value)}
                  options={stageList.map((s) => ({ value: s.id, label: s.name }))}
                />
              </div>
              {!lead.convertedClientId && (
                <Button onClick={() => setConvertOpen(true)}>
                  <CircleCheck /> Convert to client
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                    <Pencil /> Edit lead
                  </DropdownMenuItem>
                  {lostStage && lead.stage.type !== 'LOST' && (
                    <DropdownMenuItem onSelect={() => setLostStageId(lostStage.id)}>
                      <XCircle /> Mark as lost
                    </DropdownMenuItem>
                  )}
                  {can('leads.delete') && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteOpen(true)}>
                        <Trash2 /> Delete lead
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )
        }
      />

      {lead.convertedClient && (
        <Alert
          variant="success"
          title="Converted to client"
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to={`/crm/clients/${lead.convertedClient.id}`}>Open client</Link>
            </Button>
          }
        >
          Won {formatDate(lead.wonAt)} · linked to <Link to={`/crm/clients/${lead.convertedClient.id}`}>{lead.convertedClient.name}</Link>
        </Alert>
      )}
      {lead.stage.type === 'LOST' && (
        <Alert variant="danger" title={`Lost ${lead.lostAt ? formatDate(lead.lostAt) : ''}`}>
          {lead.lostReason ?? 'No reason recorded.'}
        </Alert>
      )}
      {fu && fu !== 'upcoming' && (
        <Alert variant={fu === 'overdue' ? 'danger' : 'warning'} title={fu === 'overdue' ? 'Follow-up overdue' : 'Follow-up due today'}>
          Scheduled for {formatDateTime(lead.followUpAt)}.
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-1">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-3 text-sm">
                <Row label="Contact">{lead.contactName}</Row>
                <Row label="Company">
                  {lead.companyName ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Building2 className="size-3.5 text-muted-foreground" /> {lead.companyName}
                    </span>
                  ) : (
                    '—'
                  )}
                </Row>
                <Row label="Email">
                  {lead.email ? (
                    <a href={`mailto:${lead.email}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                      <Mail className="size-3.5" /> {lead.email}
                    </a>
                  ) : (
                    '—'
                  )}
                </Row>
                <Row label="Phone">
                  {lead.phone ? (
                    <a href={`tel:${lead.phone}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                      <Phone className="size-3.5" /> {lead.phone}
                    </a>
                  ) : (
                    '—'
                  )}
                </Row>
                <Row label="Budget">{lead.budget ? formatCurrency(lead.budget, lead.currency) : '—'}</Row>
                <Row label="Timeline">{lead.expectedTimeline ?? '—'}</Row>
                <Row label="Source">{enumLabel(lead.source)}</Row>
                <Row label="Owner">
                  <MemberChip member={lead.assignedTo} />
                </Row>
                <Row label="Follow-up">
                  {lead.followUpAt ? (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5',
                        fu === 'overdue' && 'font-medium text-destructive',
                        fu === 'today' && 'font-medium text-warning',
                      )}
                    >
                      <CalendarClock className="size-3.5" /> {formatDateTime(lead.followUpAt)}
                    </span>
                  ) : (
                    '—'
                  )}
                </Row>
                {lead.interestedServices.length > 0 && (
                  <Row label="Services">
                    <div className="flex flex-wrap justify-end gap-1">
                      {lead.interestedServices.map((s) => (
                        <Badge key={s} variant="secondary">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  </Row>
                )}
                {lead.tags.length > 0 && (
                  <Row label="Tags">
                    <div className="flex flex-wrap justify-end gap-1">
                      {lead.tags.map((t) => (
                        <Badge key={t} variant="outline">
                          {t}
                        </Badge>
                      ))}
                    </div>
                  </Row>
                )}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Requirements</CardTitle>
            </CardHeader>
            <CardContent>
              {lead.requirements ? (
                <p className="whitespace-pre-wrap break-words text-sm text-foreground/90">{lead.requirements}</p>
              ) : (
                <p className="text-sm text-muted-foreground">No requirements captured yet.</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-2">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Activity</h2>
            <span className="text-xs text-muted-foreground">{lead.activitiesCount} total</span>
          </div>
          {canUpdate && <ActivityComposer onSubmit={(input) => addActivity.mutateAsync(input)} />}
          <ActivityTimeline query={activities} />
        </div>
      </div>

      {canUpdate && (
        <>
          <LeadFormDialog open={editOpen} onOpenChange={setEditOpen} lead={lead} />
          <ConvertLeadDialog open={convertOpen} onOpenChange={setConvertOpen} lead={lead} />
          <LostReasonDialog
            open={!!lostStageId}
            onOpenChange={(o) => !o && setLostStageId(null)}
            leadTitle={lead.title}
            onConfirm={(reason) => (lostStageId ? moveTo(lostStageId, reason) : undefined)}
          />
        </>
      )}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        destructive
        title="Delete this lead?"
        description="The lead and its activity will be removed from your pipeline."
        confirmLabel="Delete lead"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(lead.id);
            toast.success('Lead deleted');
            navigate('/crm/leads');
          } catch (e) {
            toast.error("Couldn't delete lead", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right">{children}</dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-4 w-48" />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-96" />
        <Skeleton className="h-96 lg:col-span-2" />
      </div>
    </div>
  );
}
