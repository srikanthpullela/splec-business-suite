import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CalendarDays, Clock, Coins, Plus, Timer } from 'lucide-react';
import { formatDuration, weekStartOf, type TimeEntryDto } from '@splec/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { useTimesheet } from '../api';
import { browserTimezone, percent, useCompanyTimezone, useToday, weekRangeLabel } from '../utils';
import { EntryDayList } from './EntryDayList';
import { LogTimeDialog } from './LogTimeDialog';
import { TimerCard, draftToInput, emptyDraft, useTimerActions, type TimerDraft } from './TimerCard';

/** Track: the running timer, today's and this week's entries, and manual logging. */
export function TrackTab() {
  const tz = useCompanyTimezone();
  const today = useToday(tz);
  const weekStart = weekStartOf(today);
  const week = useTimesheet(weekStart);
  const actions = useTimerActions();
  const [draft, setDraft] = useState<TimerDraft>(emptyDraft);
  const [dialog, setDialog] = useState<{ entry: TimeEntryDto | null } | null>(null);
  // `?new=1` (quick-create links) opens the manual entry dialog.
  const [sp, setSp] = useSearchParams();
  const quickNew = sp.get('new') === '1';
  const closeDialog = () => {
    setDialog(null);
    if (quickNew)
      setSp(
        (p) => {
          const n = new URLSearchParams(p);
          n.delete('new');
          return n;
        },
        { replace: true },
      );
  };
  const sheet = week.data;
  const todayMinutes = sheet?.days.find((d) => d.date === today)?.minutes ?? 0;
  const browserTz = browserTimezone();

  const resume = (e: TimeEntryDto) =>
    actions.start(
      draftToInput({
        description: e.description ?? '',
        projectId: e.project?.id ?? '',
        taskId: e.task?.id ?? '',
        isBillable: e.isBillable,
      }),
    );
  const logButton = (variant: 'default' | 'outline') => (
    <Button size="sm" variant={variant} onClick={() => setDialog({ entry: null })}>
      <Plus /> Log time manually
    </Button>
  );

  return (
    <div className="space-y-6">
      <TimerCard draft={draft} onDraftChange={setDraft} />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Today"
          icon={Clock}
          loading={!sheet}
          value={formatDuration(todayMinutes)}
          hint="Stopped and logged time"
        />
        <StatCard
          label="This week"
          icon={CalendarDays}
          loading={!sheet}
          value={formatDuration(sheet?.totalMinutes ?? 0)}
          hint={
            sheet?.capacityMinutes
              ? `of ${formatDuration(sheet.capacityMinutes)} weekly capacity`
              : weekRangeLabel(weekStart)
          }
        />
        <StatCard
          label="Billable this week"
          icon={Coins}
          loading={!sheet}
          value={formatDuration(sheet?.billableMinutes ?? 0)}
          hint={
            sheet?.totalMinutes
              ? `${percent(sheet.billableMinutes, sheet.totalMinutes)}% of logged time`
              : 'No time logged yet'
          }
        />
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              This week
              {sheet && <StatusBadge status={sheet.status} />}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {weekRangeLabel(weekStart)}
              {browserTz && browserTz !== tz && ` · times in company time (${tz})`}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/time?tab=timesheet">Open timesheet</Link>
            </Button>
            {logButton('default')}
          </div>
        </CardHeader>
        <CardContent>
          {week.isError ? (
            <ErrorState error={week.error} onRetry={() => void week.refetch()} compact />
          ) : !sheet ? (
            <div className="space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <EntryDayList
              entries={sheet.entries}
              today={today}
              onEdit={(entry) => setDialog({ entry })}
              onResume={resume}
              empty={
                <EmptyState
                  compact
                  icon={Timer}
                  title="No time logged this week"
                  description="Start the timer when you begin working, or log time you’ve already spent."
                  action={logButton('outline')}
                />
              }
            />
          )}
        </CardContent>
      </Card>

      <LogTimeDialog
        open={!!dialog || quickNew}
        onOpenChange={(o) => !o && closeDialog()}
        entry={dialog?.entry}
      />
    </div>
  );
}
