import { forwardRef, useMemo } from 'react';
import type { BillingType, ProjectDto, ProjectRef, TimeEntryTaskRef } from '@splec/shared';
import { Select, type SelectOption, type SelectProps } from '@/components/ui/select';
import { useAuth } from '@/lib/auth';
import { useProjectOptions } from '@/features/projects/api';
import { useMyTaskOptions } from '../api';

/** Time is billable by default, unless the project is NON_BILLABLE. */
export function billableDefault(project?: { billingType: BillingType } | null): boolean {
  return project ? project.billingType !== 'NON_BILLABLE' : true;
}

/** Visible projects for pickers (shared, cached list from the projects module). */
export function useTimeProjects() {
  const { can } = useAuth();
  const allowed = can('projects.view_all', 'projects.view_assigned');
  const q = useProjectOptions(allowed);
  const byId = useMemo(() => new Map((q.data ?? []).map((p) => [p.id, p])), [q.data]);
  return {
    projects: q.data ?? [],
    byId,
    isLoading: allowed && q.isLoading,
    unavailable: !allowed || q.isError,
  };
}

type BaseProps = Omit<SelectProps, 'value' | 'onChange' | 'options' | 'placeholder'>;

export interface ProjectSelectProps extends BaseProps {
  value: string;
  onValueChange: (projectId: string, project: ProjectDto | null) => void;
  /** Keeps an entry's current project selectable even if it is no longer in the list. */
  current?: ProjectRef | null;
  placeholder?: string;
}

export const ProjectSelect = forwardRef<HTMLSelectElement, ProjectSelectProps>(
  ({ value, onValueChange, current, placeholder = 'No project', ...props }, ref) => {
    const { projects, byId, isLoading } = useTimeProjects();
    const options: SelectOption[] = projects.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }));
    if (current && !byId.has(current.id))
      options.unshift({ value: current.id, label: `${current.code} · ${current.name}` });
    return (
      <Select
        ref={ref}
        value={value}
        onChange={(e) => onValueChange(e.target.value, byId.get(e.target.value) ?? null)}
        options={options}
        placeholder={isLoading ? 'Loading projects…' : placeholder}
        {...props}
      />
    );
  },
);
ProjectSelect.displayName = 'ProjectSelect';

export interface TaskSelectProps extends BaseProps {
  projectId: string;
  value: string;
  onValueChange: (taskId: string) => void;
  current?: TimeEntryTaskRef | null;
}

/** My tasks in the selected project (disabled until a project is picked). */
export const TaskSelect = forwardRef<HTMLSelectElement, TaskSelectProps>(
  ({ projectId, value, onValueChange, current, disabled, ...props }, ref) => {
    const { can } = useAuth();
    const q = useMyTaskOptions(projectId || null, can('tasks.view_all', 'tasks.view_assigned'));
    const options: SelectOption[] = (q.data ?? []).map((t) => ({
      value: t.id,
      label: `${t.key} · ${t.title}${t.status === 'DONE' ? ' (done)' : ''}`,
    }));
    if (current && !options.some((o) => o.value === current.id))
      options.unshift({ value: current.id, label: `${current.key} · ${current.title}` });
    const placeholder = !projectId
      ? 'Pick a project first'
      : q.isLoading
        ? 'Loading tasks…'
        : options.length
          ? 'No task'
          : 'No tasks assigned to you';
    return (
      <Select
        ref={ref}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        options={options}
        placeholder={placeholder}
        disabled={disabled || !projectId}
        {...props}
      />
    );
  },
);
TaskSelect.displayName = 'TaskSelect';
