import { Check, Circle } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Mirrors `passwordSchema` in @splec/shared. */
export const PASSWORD_RULES = [
  { id: 'length', label: 'At least 10 characters', test: (v: string) => v.length >= 10 && v.length <= 128 },
  { id: 'lower', label: 'A lowercase letter', test: (v: string) => /[a-z]/.test(v) },
  { id: 'upper', label: 'An uppercase letter', test: (v: string) => /[A-Z]/.test(v) },
  { id: 'number', label: 'A number', test: (v: string) => /[0-9]/.test(v) },
] as const;

export function passwordScore(value: string): number {
  return PASSWORD_RULES.filter((r) => r.test(value)).length;
}

export function PasswordChecklist({ value, id }: { value: string; id?: string }) {
  const score = passwordScore(value);
  const strength = score <= 1 ? 'Weak' : score <= 3 ? 'Almost there' : 'Strong';
  return (
    <div id={id} className="space-y-2" aria-live="polite">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-hidden>
          {PASSWORD_RULES.map((r, i) => (
            <span
              key={r.id}
              className={cn(
                'h-1 flex-1 rounded-full bg-muted transition-colors',
                i < score && (score <= 1 ? 'bg-destructive' : score <= 3 ? 'bg-warning' : 'bg-success'),
              )}
            />
          ))}
        </div>
        {value && <span className="w-20 text-right text-[11px] font-medium text-muted-foreground">{strength}</span>}
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
        {PASSWORD_RULES.map((r) => {
          const ok = r.test(value);
          return (
            <li key={r.id} className={cn('flex items-center gap-1.5 text-xs', ok ? 'text-success' : 'text-muted-foreground')}>
              {ok ? <Check className="size-3.5" strokeWidth={2.5} /> : <Circle className="size-3" />}
              <span>{r.label}</span>
              <span className="sr-only">{ok ? '(met)' : '(not met)'}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
