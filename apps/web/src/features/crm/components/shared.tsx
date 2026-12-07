import { forwardRef, useState, type InputHTMLAttributes } from 'react';
import type { EmployeeOptionDto, MemberRef, PipelineStageRef } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Select, type SelectProps } from '@/components/ui/select';
import { cn } from '@/lib/utils';

/** Coloured pill for a pipeline stage (uses the stage's own colour). */
export function StageBadge({ stage, className }: { stage: Pick<PipelineStageRef, 'name' | 'color'>; className?: string }) {
  const color = stage.color ?? '#64748b';
  return (
    <span
      className={cn('inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs font-medium leading-4', className)}
      style={{ borderColor: `${color}55`, backgroundColor: `${color}1a`, color }}
    >
      <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
      {stage.name}
    </span>
  );
}

export function MemberChip({ member, empty = 'Unassigned' }: { member: MemberRef | null; empty?: string }) {
  if (!member) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={member.name} src={member.avatarUrl} size="xs" />
      <span className="truncate">{member.name}</span>
    </span>
  );
}

/** Native select of active company members (value = membershipId). */
export const MemberSelect = forwardRef<HTMLSelectElement, SelectProps & { members: EmployeeOptionDto[] | undefined; emptyLabel?: string }>(
  ({ members, emptyLabel = 'Unassigned', ...props }, ref) => (
    <Select
      ref={ref}
      placeholder={emptyLabel}
      options={(members ?? []).map((m) => ({ value: m.membershipId, label: m.designation ? `${m.name} — ${m.designation}` : m.name }))}
      {...props}
    />
  ),
);
MemberSelect.displayName = 'MemberSelect';

/** Comma-separated text ⇄ string[] input (tags, services). */
export function ListInput({
  value,
  onChange,
  ...props
}: { value: string[] | undefined; onChange: (v: string[]) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(() => (value ?? []).join(', '));
  return (
    <Input
      {...props}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(
          e.target.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        );
      }}
    />
  );
}

/** ISO datetime ⇄ `<input type="datetime-local">` value. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export type FollowUpState = 'overdue' | 'today' | 'upcoming' | null;

export function followUpState(iso: string | null | undefined, now = new Date()): FollowUpState {
  if (!iso) return null;
  const d = new Date(iso);
  if (d.getTime() < now.getTime()) return 'overdue';
  if (d.toDateString() === now.toDateString()) return 'today';
  return 'upcoming';
}

export const STAGE_COLORS = ['#64748b', '#0ea5e9', '#6366f1', '#8b5cf6', '#ec4899', '#f59e0b', '#f97316', '#14b8a6', '#10b981', '#ef4444'];
