import { useState } from 'react';
import { Check, ChevronDown, ClipboardCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { formatDuration, type TimesheetStatus, type TimesheetSummaryDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiErrorMessage } from '@/lib/api';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import { useApprovals, useTimesheet, useTimesheetDecision } from '../api';
import { percent, useCompanyTimezone, useToday, weekRangeLabel } from '../utils';
import { EntryDayList } from './EntryDayList';
import { RejectTimesheetDialog } from './RejectTimesheetDialog';
import { TimesheetGrid } from './TimesheetGrid';

const VIEWS: { value: TimesheetStatus; label: string }[] = [
  { value: 'SUBMITTED', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Changes requested' },
];

/** Timesheets waiting for the caller's decision (people on projects they manage, or everyone with view-all). */
export function ApprovalsTab() {
  const [status, setStatus] = useState<TimesheetStatus>('SUBMITTED');
  const q = useApprovals(status);
  const [rejecting, setRejecting] = useState<TimesheetSummaryDto | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={status} onValueChange={(v) => setStatus(v as TimesheetStatus)}>
          <TabsList variant="pill">
            {VIEWS.map((v) => (
              <TabsTrigger key={v.value} value={v.value}>
                {v.label}
                {v.value === 'SUBMITTED' && status === 'SUBMITTED' && q.data && q.data.length > 0 && (
                  <span className="tabular-nums text-muted-foreground">{q.data.length}</span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <p className="text-sm text-muted-foreground">
          Approve whole weeks; reject with a reason so the person knows what to change.
        </p>
      </div>

      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : !q.data?.length ? (
        <Card>
          <EmptyState
            icon={ClipboardCheck}
            title={status === 'SUBMITTED' ? 'Nothing waiting for approval' : 'No timesheets here yet'}
            description={
              status === 'SUBMITTED'
                ? 'Submitted timesheets of people on projects you manage (or report to you) appear here.'
                : 'Timesheets you can decide will be listed here once they have been reviewed.'
            }
          />
        </Card>
      ) : (
        <div className="space-y-2">
          {q.data.map((s) => (
            <ApprovalRow key={s.id} sheet={s} onReject={() => setRejecting(s)} />
          ))}
        </div>
      )}
      <RejectTimesheetDialog
        timesheetId={rejecting?.id ?? null}
        who={rejecting?.member.name ?? 'They'}
        onOpenChange={(o) => !o && setRejecting(null)}
      />
    </div>
  );
}

function ApprovalRow({ sheet, onReject }: { sheet: TimesheetSummaryDto; onReject: () => void }) {
  const [open, setOpen] = useState(false);
  const decide = useTimesheetDecision();
  const billable = percent(sheet.billableMinutes, sheet.totalMinutes);
  const approve = () =>
    decide.mutate(
      { id: sheet.id, action: 'approve' },
      {
        onSuccess: () => toast.success(`Approved ${sheet.member.name}'s timesheet`),
        onError: (e) => toast.error("Couldn't approve the timesheet", { description: apiErrorMessage(e) }),
      },
    );
  const reopen = () =>
    decide.mutate(
      { id: sheet.id, action: 'reopen' },
      {
        onSuccess: () => toast.success('Timesheet reopened'),
        onError: (e) => toast.error("Couldn't reopen the timesheet", { description: apiErrorMessage(e) }),
      },
    );

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <ChevronDown
            className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
          />
          <Avatar name={sheet.member.name} src={sheet.member.avatarUrl} size="sm" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{sheet.member.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              Week of {weekRangeLabel(sheet.weekStart)}
              {sheet.submittedAt && ` · submitted ${formatRelative(sheet.submittedAt)}`}
            </span>
          </span>
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          {sheet.projects.slice(0, 3).map((p) => (
            <Badge key={p.id} variant="outline" title={p.name}>
              {p.code}
            </Badge>
          ))}
          {sheet.projects.length > 3 && <Badge variant="neutral">+{sheet.projects.length - 3}</Badge>}
        </div>
        <div className="w-28 text-right">
          <div className="text-sm font-semibold tabular-nums">{formatDuration(sheet.totalMinutes)}</div>
          <div className="text-xs text-muted-foreground">
            {billable === null ? '—' : `${billable}% billable`}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {sheet.status === 'SUBMITTED' ? (
            <>
              <Button size="sm" variant="outline" onClick={onReject}>
                <X /> Reject
              </Button>
              <Button size="sm" onClick={approve} loading={decide.isPending}>
                <Check /> Approve
              </Button>
            </>
          ) : (
            <>
              <StatusBadge status={sheet.status} />
              {sheet.status === 'APPROVED' && (
                <Button size="sm" variant="ghost" onClick={reopen} loading={decide.isPending}>
                  Reopen
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      {sheet.status !== 'SUBMITTED' && (sheet.decidedAt || sheet.rejectionReason) && (
        <p className="border-t bg-subtle px-4 py-2 text-xs text-muted-foreground">
          {sheet.decidedBy ? `${sheet.decidedBy.name} · ` : ''}
          {sheet.decidedAt ? formatDateTime(sheet.decidedAt) : ''}
          {sheet.rejectionReason ? ` — “${sheet.rejectionReason}”` : ''}
        </p>
      )}
      {open && <ApprovalDetail memberId={sheet.member.membershipId} weekStart={sheet.weekStart} />}
    </Card>
  );
}

function ApprovalDetail({ memberId, weekStart }: { memberId: string; weekStart: string }) {
  const tz = useCompanyTimezone();
  const today = useToday(tz);
  const q = useTimesheet(weekStart, memberId);
  return (
    <div className="space-y-4 border-t bg-subtle/50 p-4">
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
      ) : !q.data ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <>
          <TimesheetGrid sheet={q.data} today={today} />
          <EntryDayList entries={q.data.entries} today={today} />
        </>
      )}
    </div>
  );
}
