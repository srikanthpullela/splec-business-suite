import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  CreateTimeEntryInput,
  Paginated,
  RejectTimesheetInput,
  StartTimerInput,
  TaskDto,
  TimeEntryDto,
  TimeReportDto,
  TimeReportGroupBy,
  TimerStateDto,
  TimesheetDto,
  TimesheetStatus,
  TimesheetSummaryDto,
  UpdateTimeEntryInput,
} from '@splec/shared';
import { api } from '@/lib/api';

export interface EntryListParams {
  from?: string;
  to?: string;
  projectId?: string;
  taskId?: string;
  memberId?: string;
  all?: boolean;
  billable?: boolean;
  running?: boolean;
  page?: number;
  pageSize?: number;
  sort?: string;
}

export interface ReportParams {
  from: string;
  to: string;
  groupBy: TimeReportGroupBy;
  projectId?: string;
  memberId?: string;
}

export const timeKeys = {
  all: ['time'] as const,
  timer: ['time', 'timer'] as const,
  entries: (p: EntryListParams) => ['time', 'entries', p] as const,
  timesheet: (weekStart: string, memberId?: string) =>
    ['time', 'timesheet', weekStart, memberId ?? 'me'] as const,
  approvals: (status: TimesheetStatus) => ['time', 'approvals', status] as const,
  report: (p: ReportParams) => ['time', 'report', p] as const,
  myTasks: (projectId: string) => ['time', 'my-tasks', projectId] as const,
};

/** Time changes affect every time view, plus the actual hours of the tasks involved. */
function invalidateTime(qc: QueryClient, taskIds: (string | null | undefined)[] = []) {
  void qc.invalidateQueries({ queryKey: timeKeys.all });
  for (const id of new Set(taskIds.filter((t): t is string => !!t)))
    void qc.invalidateQueries({ queryKey: ['tasks', 'detail', id] });
}

// ───────────── Timer ─────────────

export function useTimer(enabled = true) {
  return useQuery({
    queryKey: timeKeys.timer,
    queryFn: ({ signal }) => api.get<TimerStateDto>('/time/timer', { signal }),
    enabled,
    staleTime: 15_000,
    refetchInterval: enabled ? 60_000 : false,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

function useTimerMutation<V>(fn: (v: V) => Promise<TimerStateDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (res) => {
      qc.setQueryData<TimerStateDto>(timeKeys.timer, { ...res, stopped: null, warning: null });
      invalidateTime(qc, [res.running?.task?.id, res.stopped?.task?.id]);
    },
  });
}

export function useStartTimer() {
  return useTimerMutation((body: StartTimerInput) => api.post<TimerStateDto>('/time/timer/start', body));
}

export function useStopTimer() {
  return useTimerMutation((_: void) => api.post<TimerStateDto>('/time/timer/stop'));
}

// ───────────── Entries ─────────────

export function useTimeEntries(params: EntryListParams, enabled = true) {
  return useQuery({
    queryKey: timeKeys.entries(params),
    queryFn: ({ signal }) =>
      api.get<Paginated<TimeEntryDto>>('/time/entries', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCreateTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTimeEntryInput) => api.post<TimeEntryDto>('/time/entries', body),
    onSuccess: (e) => invalidateTime(qc, [e.task?.id]),
  });
}

export function useUpdateTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateTimeEntryInput; previousTaskId?: string | null }) =>
      api.patch<TimeEntryDto>(`/time/entries/${id}`, body),
    onSuccess: (e, vars) => invalidateTime(qc, [e.task?.id, vars.previousTaskId]),
  });
}

export function useDeleteTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entry: Pick<TimeEntryDto, 'id' | 'task'>) => api.delete(`/time/entries/${entry.id}`),
    onSuccess: (_, entry) => invalidateTime(qc, [entry.task?.id]),
  });
}

// ───────────── Timesheets ─────────────

export function useTimesheet(weekStart: string, memberId?: string, enabled = true) {
  return useQuery({
    queryKey: timeKeys.timesheet(weekStart, memberId),
    queryFn: ({ signal }) =>
      api.get<TimesheetDto>(`/time/timesheets/${weekStart}`, { query: { memberId }, signal }),
    placeholderData: keepPreviousData,
    enabled: enabled && !!weekStart,
  });
}

export function useSubmitTimesheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (weekStart: string) => api.post<TimesheetDto>(`/time/timesheets/${weekStart}/submit`),
    onSuccess: () => invalidateTime(qc),
  });
}

export type TimesheetDecision =
  | { id: string; action: 'approve' }
  | { id: string; action: 'reject'; body: RejectTimesheetInput }
  | { id: string; action: 'reopen' };

export function useTimesheetDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: TimesheetDecision) =>
      api.post<TimesheetSummaryDto>(
        `/time/timesheets/${d.id}/${d.action}`,
        d.action === 'reject' ? d.body : undefined,
      ),
    onSuccess: () => {
      invalidateTime(qc);
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useApprovals(status: TimesheetStatus = 'SUBMITTED', enabled = true) {
  return useQuery({
    queryKey: timeKeys.approvals(status),
    queryFn: ({ signal }) => api.get<TimesheetSummaryDto[]>('/time/approvals', { query: { status }, signal }),
    enabled,
  });
}

// ───────────── Reports ─────────────

export function useTimeReport(params: ReportParams, enabled = true) {
  return useQuery({
    queryKey: timeKeys.report(params),
    queryFn: ({ signal }) => api.get<TimeReportDto>('/time/reports', { query: { ...params }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

// ───────────── Pickers ─────────────

/** Tasks assigned to me in a project (time pickers). */
export function useMyTaskOptions(projectId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: timeKeys.myTasks(projectId ?? ''),
    queryFn: ({ signal }) =>
      api
        .get<Paginated<TaskDto>>('/tasks', {
          query: { projectId, assigneeId: 'me', pageSize: 100, sort: '-updatedAt' },
          signal,
        })
        .then((r) => r.items),
    enabled: enabled && !!projectId,
    staleTime: 60_000,
    retry: false,
  });
}
