import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Check, ChevronLeft, ChevronRight, Plus, Send, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  currentWeekStart,
  formatDuration,
  isoDateAddDays,
  weekStartOf,
  type TimeEntryDto,
} from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { useMemberOptions } from '@/features/projects/api';
import { useSubmitTimesheet, useTimesheet, useTimesheetDecision } from '../api';
import { isIsoDate, percent, useCompanyTimezone, useToday, weekRangeLabel } from '../utils';
import { EntryDayList } from './EntryDayList';
import { LogTimeDialog } from './LogTimeDialog';
import { RejectTimesheetDialog } from './RejectTimesheetDialog';
import { TimesheetGrid } from './TimesheetGrid';

type Confirm = 'submit' | 'reopen' | 'withdraw' | null;

/** Weekly timesheet: grid, totals, submission and (for approvers) decisions. `?week=` and `?member=` are URL-synced. */
export function TimesheetTab() {
  const { can, session } = useAuth();
  const tz = useCompanyTimezone();
  const today = useToday(tz);
  const thisWeek = currentWeekStart(tz);
  const [sp, setSp] = useSearchParams();
  const rawWeek = sp.get('week');
  const week = weekStartOf(isIsoDate(rawWeek) ? rawWeek : today);
  const viewAll = can('time.view_all');
  const member = sp.get('member') ?? undefined;
  const q = useTimesheet(week, member);
  const submit = useSubmitTimesheet();
  const decide = useTimesheetDecision();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ entry: TimeEntryDto | null } | null>(null);
  const sheet = q.data;
  const ready = !!sheet && !q.isPlaceholderData;

  const setParam = (key: 'week' | 'member', value: string | undefined) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (value) n.set(key, value);
        else n.delete(key);
        return n;
      },
      { replace: true },
    );
  const goWeek = (w: string) => setParam('week', w === thisWeek ? undefined : w);

  const run = (action: Exclude<Confirm, null>) => {
    if (!sheet) return;
    const p =
      action === 'submit'
        ? submit
            .mutateAsync(week)
            .then(() =>
              toast.success('Timesheet submitted', {
                description: 'Your entries for the week are locked until it is approved or reopened.',
              }),
            )
        : decide
            .mutateAsync({ id: sheet.id!, action: 'reopen' })
            .then(() => toast.success(action === 'withdraw' ? 'Submission withdrawn' : 'Timesheet reopened'));
    return p.catch((e) => {
      toast.error("Couldn't update the timesheet", { description: apiErrorMessage(e) });
      throw e;
    });
  };
  const approve = () =>
    sheet &&
    decide.mutate(
      { id: sheet.id!, action: 'approve' },
      {
        onSuccess: () => toast.success(`Approved ${sheet.member.name}'s timesheet`),
        onError: (e) => toast.error("Couldn't approve the timesheet", { description: apiErrorMessage(e) }),
      },
    );

  const canEditEntries =
    !!sheet &&
    !sheet.locked &&
    (sheet.isMine ? can('time.track') : can('time.view_all') && can('time.approve'));
  const logDefaultsDate = week <= today && today <= isoDateAddDays(week, 6) ? today : week;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Previous week"
            onClick={() => goWeek(isoDateAddDays(week, -7))}
          >
            <ChevronLeft />
          </Button>
          <span className="min-w-44 text-center text-sm font-semibold">{weekRangeLabel(week)}</span>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Next week"
            onClick={() => goWeek(isoDateAddDays(week, 7))}
            disabled={week >= thisWeek}
          >
            <ChevronRight />
          </Button>
        </div>
        {week !== thisWeek && (
          <Button variant="ghost" size="sm" onClick={() => goWeek(thisWeek)}>
            This week
          </Button>
        )}
        {viewAll && (
          <MemberPicker
            value={member ?? ''}
            meId={session?.membership?.id}
            onChange={(m) => setParam('member', m || undefined)}
          />
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {sheet && <StatusBadge status={sheet.status} />}
          {ready && sheet.canDecide && (
            <>
              <Button size="sm" variant="outline" onClick={() => setRejecting(sheet.id)}>
                <X /> Reject
              </Button>
              <Button size="sm" onClick={approve} loading={decide.isPending}>
                <Check /> Approve
              </Button>
            </>
          )}
          {ready && sheet.canReopen && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirm(sheet.isMine && sheet.status === 'SUBMITTED' ? 'withdraw' : 'reopen')}
            >
              <Undo2 /> {sheet.isMine && sheet.status === 'SUBMITTED' ? 'Withdraw' : 'Reopen'}
            </Button>
          )}
          {ready && sheet.isMine && (sheet.status === 'DRAFT' || sheet.status === 'REJECTED') && (
            <Tooltip content={sheet.submitBlockedReason} disabled={sheet.canSubmit}>
              <span>
                <Button size="sm" onClick={() => setConfirm('submit')} disabled={!sheet.canSubmit}>
                  <Send /> {sheet.status === 'REJECTED' ? 'Resubmit week' : 'Submit week'}
                </Button>
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !sheet ? (
        <div className="space-y-3">
          <Skeleton className="h-56 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      ) : (
        <>
          {sheet.status === 'REJECTED' && (
            <Alert
              variant="danger"
              title={`Changes requested${sheet.decidedBy ? ` by ${sheet.decidedBy.name}` : ''}`}
            >
              {sheet.rejectionReason ?? 'No reason given.'}
              {sheet.isMine && ' Edit your entries, then resubmit the week.'}
            </Alert>
          )}
          {(sheet.submittedAt || sheet.decidedAt) && sheet.status !== 'REJECTED' && (
            <p className="text-sm text-muted-foreground">
              {sheet.submittedAt && `Submitted ${formatDateTime(sheet.submittedAt)}`}
              {sheet.status === 'APPROVED' &&
                sheet.decidedAt &&
                ` · approved by ${sheet.decidedBy?.name ?? 'an approver'} on ${formatDateTime(sheet.decidedAt)}`}
            </p>
          )}
          {!sheet.isMine && (
            <p className="text-sm text-muted-foreground">Viewing {sheet.member.name}’s timesheet.</p>
          )}

          <TimesheetGrid sheet={sheet} today={today} />

          <div className="grid gap-3 text-sm sm:grid-cols-4">
            <Summary label="Total" value={formatDuration(sheet.totalMinutes)} />
            <Summary
              label="Billable"
              value={`${formatDuration(sheet.billableMinutes)}${sheet.totalMinutes ? ` · ${percent(sheet.billableMinutes, sheet.totalMinutes)}%` : ''}`}
            />
            <Summary label="Non-billable" value={formatDuration(sheet.nonBillableMinutes)} />
            <Summary
              label="Weekly capacity"
              value={sheet.capacityMinutes ? formatDuration(sheet.capacityMinutes) : 'Not set'}
              hint="Context only"
            />
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>Entries</CardTitle>
              {sheet.isMine && !sheet.locked && can('time.track') && (
                <Button size="sm" variant="outline" onClick={() => setDialog({ entry: null })}>
                  <Plus /> Log time
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <EntryDayList
                entries={sheet.entries}
                today={today}
                onEdit={canEditEntries ? (entry) => setDialog({ entry }) : undefined}
                empty={
                  <EmptyState
                    compact
                    title="No entries this week"
                    description={
                      sheet.isMine ? 'Logged and timed work for this week shows up here.' : undefined
                    }
                  />
                }
              />
            </CardContent>
          </Card>
        </>
      )}

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm === 'submit'
            ? `Submit the week of ${weekRangeLabel(week)}?`
            : confirm === 'withdraw'
              ? 'Withdraw this submission?'
              : 'Reopen this timesheet?'
        }
        description={
          confirm === 'submit'
            ? `${formatDuration(sheet?.totalMinutes ?? 0)} will be sent for approval. Entries in this week are locked until the timesheet is approved or reopened.`
            : confirm === 'withdraw'
              ? 'The week goes back to draft so you can make changes and submit again.'
              : `The week goes back to draft and ${sheet?.isMine ? 'you' : sheet?.member.name} can edit it again. It will need to be resubmitted and approved.`
        }
        confirmLabel={confirm === 'submit' ? 'Submit week' : confirm === 'withdraw' ? 'Withdraw' : 'Reopen'}
        onConfirm={() => (confirm ? run(confirm) : undefined)}
      />
      <RejectTimesheetDialog
        timesheetId={rejecting}
        who={sheet?.member.name ?? 'They'}
        onOpenChange={(o) => !o && setRejecting(null)}
      />
      <LogTimeDialog
        open={!!dialog}
        onOpenChange={(o) => !o && setDialog(null)}
        entry={dialog?.entry}
        defaults={{ date: logDefaultsDate }}
      />
    </div>
  );
}

function Summary({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2.5">
      <div className="text-xs text-muted-foreground">
        {label}
        {hint && <span className="ml-1 text-muted-foreground/70">({hint})</span>}
      </div>
      <div className="font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function MemberPicker({
  value,
  meId,
  onChange,
}: {
  value: string;
  meId?: string;
  onChange: (membershipId: string) => void;
}) {
  const { options } = useMemberOptions();
  return (
    <div className="w-56">
      <Select
        aria-label="Person"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="My timesheet"
        options={options
          .filter((o) => o.membershipId !== meId)
          .map((o) => ({ value: o.membershipId, label: o.name }))}
      />
    </div>
  );
}
