import { useSearchParams } from 'react-router';
import { BarChart3, CalendarDays, ClipboardCheck, Timer } from 'lucide-react';
import type { PermissionKey } from '@splec/shared';
import { PageHeader } from '@/components/ui/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { useApprovals } from './api';
import { ApprovalsTab } from './components/ApprovalsTab';
import { ReportsTab } from './components/ReportsTab';
import { TimesheetTab } from './components/TimesheetTab';
import { TrackTab } from './components/TrackTab';

const TABS: { value: string; label: string; icon: typeof Timer; perms: PermissionKey[] }[] = [
  { value: 'track', label: 'Track', icon: Timer, perms: ['time.track'] },
  { value: 'timesheet', label: 'Timesheet', icon: CalendarDays, perms: ['time.track', 'time.view_all'] },
  { value: 'approvals', label: 'Approvals', icon: ClipboardCheck, perms: ['time.approve'] },
  { value: 'reports', label: 'Reports', icon: BarChart3, perms: ['time.track', 'time.view_all'] },
];

/** Time tracking: timer & manual entries, weekly timesheets, approvals and reports. Tabs are URL-synced (`?tab=`). */
export default function TimeTrackingPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tabs = TABS.filter((t) => can(...t.perms));
  const requested = sp.get('tab');
  const tab = tabs.find((t) => t.value === requested)?.value ?? tabs[0]?.value ?? 'track';
  const pending = useApprovals('SUBMITTED', can('time.approve'));
  const pendingCount = pending.data?.length ?? 0;

  const setTab = (t: string) =>
    setSp(
      (p) => {
        const n = new URLSearchParams();
        if (t !== tabs[0]?.value) n.set('tab', t);
        // Keep only the filters that belong to the target tab.
        const keep =
          t === 'timesheet'
            ? ['week', 'member']
            : t === 'reports'
              ? ['period', 'from', 'to', 'group', 'project', 'member']
              : [];
        for (const k of keep) {
          const v = p.get(k);
          if (v) n.set(k, v);
        }
        return n;
      },
      { replace: true },
    );

  return (
    <>
      <PageHeader
        title="Time tracking"
        description="Track time with a timer or log it manually, submit weekly timesheets and see where the hours go. Self-reported time only — no screenshots or activity monitoring."
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              <t.icon /> {t.label}
              {t.value === 'approvals' && pendingCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-4 text-primary-foreground tabular-nums">
                  {pendingCount}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="track">{tab === 'track' && <TrackTab />}</TabsContent>
        <TabsContent value="timesheet">{tab === 'timesheet' && <TimesheetTab />}</TabsContent>
        <TabsContent value="approvals">{tab === 'approvals' && <ApprovalsTab />}</TabsContent>
        <TabsContent value="reports">{tab === 'reports' && <ReportsTab />}</TabsContent>
      </Tabs>
    </>
  );
}
