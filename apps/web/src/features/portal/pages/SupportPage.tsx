import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { LifeBuoy, MessageSquare, Plus } from 'lucide-react';
import {
  PORTAL_PRIORITY_LABELS,
  PORTAL_REQUEST_PRIORITIES,
  createSupportRequestSchema,
  type CreateSupportRequest,
  type CreateSupportRequestInput,
  type PortalSupportRequestDto,
} from '@splec/shared';
import { apiErrorMessage } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useCreateSupportRequest, usePortalProjects, usePortalSupport } from '../api';
import { PortalPageHeader, PortalStatusBadge } from '../components/primitives';
import { usePortalTaskDrawer } from '../components/TaskDrawer';
import { usePortal, usePortalTitle } from '../lib';

type Status = 'open' | 'closed' | 'all';

export default function SupportPage() {
  const me = usePortal();
  usePortalTitle('Support');
  const [sp, setSp] = useSearchParams();
  const drawer = usePortalTaskDrawer();
  const [status, setStatus] = useState<Status>('open');
  const [page, setPage] = useState(1);
  const q = usePortalSupport({ page, pageSize: 20, status });
  const creating = sp.get('new') === '1';

  const setCreating = (open: boolean) =>
    setSp(
      (p) => {
        if (open) p.set('new', '1');
        else {
          p.delete('new');
          p.delete('project');
        }
        return p;
      },
      { replace: true },
    );

  return (
    <>
      <PortalPageHeader
        title="Support"
        description={`Ask ${me.company.name} for help, report a problem or request a change. You can follow progress and reply to the team here.`}
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> New request
          </Button>
        }
      />
      <Card>
        <CardHeader className="pb-3">
          <Tabs
            value={status}
            onValueChange={(v) => {
              setStatus(v as Status);
              setPage(1);
            }}
          >
            <TabsList variant="pill">
              <TabsTrigger value="open">Open</TabsTrigger>
              <TabsTrigger value="closed">Resolved</TabsTrigger>
              <TabsTrigger value="all">All</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent className="px-0 pb-0 sm:px-5 sm:pb-5">
          <DataTable<PortalSupportRequestDto>
            label="Support requests"
            data={q.data}
            loading={q.isLoading}
            error={q.error}
            onRetry={() => void q.refetch()}
            getRowId={(r) => r.id}
            onRowClick={(r) => drawer.open(r.id)}
            onPageChange={setPage}
            emptyState={
              <EmptyState
                icon={LifeBuoy}
                title={status === 'closed' ? 'No resolved requests yet' : status === 'open' ? 'No open requests' : 'No requests yet'}
                description="Raise a request whenever you need something — the team will pick it up and reply here."
                action={
                  <Button variant="outline" onClick={() => setCreating(true)}>
                    <Plus /> New request
                  </Button>
                }
                compact
              />
            }
            columns={[
              {
                id: 'title',
                header: 'Request',
                cell: (r) => (
                  <div className="min-w-0">
                    <p className="truncate font-medium">{r.title}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono">{r.key}</span> · {r.project.name}
                    </p>
                  </div>
                ),
              },
              {
                id: 'priority',
                header: 'Priority',
                hideOnMobile: true,
                cell: (r) => (
                  <Badge variant={r.priority === 'HIGHEST' ? 'danger' : r.priority === 'HIGH' ? 'warning' : 'neutral'}>{PORTAL_PRIORITY_LABELS[r.priority]}</Badge>
                ),
              },
              {
                id: 'requestedBy',
                header: 'Raised by',
                hideOnMobile: true,
                cell: (r) => (
                  <span className="text-sm">
                    {r.requestedBy?.isMe ? 'You' : (r.requestedBy?.name ?? '—')}
                    <span className="block text-xs text-muted-foreground">{formatDate(r.createdAt)}</span>
                  </span>
                ),
              },
              {
                id: 'updated',
                header: 'Last update',
                hideOnMobile: true,
                cell: (r) => (
                  <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                    {formatRelative(r.updatedAt)}
                    {r.commentCount > 0 && (
                      <span className="inline-flex items-center gap-0.5">
                        <MessageSquare className="size-3.5" /> {r.commentCount}
                      </span>
                    )}
                  </span>
                ),
              },
              { id: 'status', header: 'Status', cell: (r) => <PortalStatusBadge status={r.status} /> },
            ]}
          />
        </CardContent>
      </Card>
      <NewRequestDialog
        open={creating}
        onOpenChange={setCreating}
        defaultProjectId={sp.get('project')}
        onCreated={(id) =>
          setSp(
            (p) => {
              p.delete('new');
              p.delete('project');
              p.set('task', id);
              return p;
            },
            { replace: true },
          )
        }
      />
    </>
  );
}

function NewRequestDialog({
  open,
  onOpenChange,
  defaultProjectId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  defaultProjectId: string | null;
  onCreated: (id: string) => void;
}) {
  const me = usePortal();
  const projects = usePortalProjects();
  const create = useCreateSupportRequest();
  const options = useMemo(
    () => (projects.data ?? []).filter((p) => p.status !== 'CANCELLED').map((p) => ({ value: p.id, label: p.name })),
    [projects.data],
  );
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateSupportRequestInput, unknown, CreateSupportRequest>({
    resolver: zodResolver(createSupportRequestSchema),
    defaultValues: { projectId: '', title: '', description: '', priority: 'MEDIUM' },
  });

  useEffect(() => {
    if (!open) return;
    const preferred = options.find((o) => o.value === defaultProjectId)?.value ?? (options.length === 1 ? options[0]!.value : '');
    reset({ projectId: preferred, title: '', description: '', priority: 'MEDIUM' });
  }, [open, options, defaultProjectId, reset]);

  const onSubmit = handleSubmit(async (v) => {
    try {
      const created = await create.mutateAsync(v);
      toast.success('Request sent', { description: `${created.key} · the ${me.company.name} team has been notified.` });
      onCreated(created.id);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error('Couldn’t send your request', { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !isSubmitting && onOpenChange(o)}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>New support request</DialogTitle>
          <DialogDescription>Tell us what you need. The more detail you share, the faster we can help.</DialogDescription>
        </DialogHeader>
        {!projects.isLoading && options.length === 0 ? (
          <EmptyState
            icon={LifeBuoy}
            title="No projects to raise a request on"
            description={`Requests are linked to a project. Contact ${me.company.name}${me.company.email ? ` at ${me.company.email}` : ''} and we’ll help directly.`}
            compact
          />
        ) : (
          <form id="new-request" onSubmit={onSubmit} className="space-y-4" noValidate>
            <FormField label="Project" required error={errors.projectId?.message}>
              <Select options={options} placeholder={projects.isLoading ? 'Loading…' : 'Choose a project'} {...register('projectId')} />
            </FormField>
            <FormField label="Summary" required error={errors.title?.message}>
              <Input placeholder="e.g. Contact form shows an error on submit" maxLength={200} {...register('title')} />
            </FormField>
            <FormField label="Details" required error={errors.description?.message} description="What happened, where, and what you expected instead. Include links or steps if you can.">
              <Textarea rows={6} maxLength={5000} {...register('description')} />
            </FormField>
            <FormField label="Priority" error={errors.priority?.message}>
              <Select options={PORTAL_REQUEST_PRIORITIES.map((p) => ({ value: p, label: PORTAL_PRIORITY_LABELS[p] }))} {...register('priority')} />
            </FormField>
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          {options.length > 0 && (
            <Button type="submit" form="new-request" loading={isSubmitting}>
              Send request
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
