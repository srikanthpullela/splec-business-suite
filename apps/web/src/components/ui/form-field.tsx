import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';
import type { FieldErrors, FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Label } from './label';

export interface FormFieldProps {
  label?: ReactNode;
  /** Error message (string) — typically `errors.name?.message`. */
  error?: string;
  description?: ReactNode;
  required?: boolean;
  className?: string;
  /** Optional element on the right side of the label row (e.g. "Forgot password?"). */
  labelAside?: ReactNode;
  /** Explicit id; otherwise one is generated and injected into the single child control. */
  htmlFor?: string;
  children: ReactNode;
}

/**
 * Label + control + description + error, wired up for a11y.
 * The single child element receives `id`, `aria-invalid` and `aria-describedby`.
 */
export function FormField({ label, error, description, required, className, labelAside, htmlFor, children }: FormFieldProps) {
  const autoId = useId();
  const id = htmlFor ?? autoId;
  const descId = description ? `${id}-desc` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [descId, errId].filter(Boolean).join(' ') || undefined;

  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id: (children.props as { id?: string }).id ?? id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
      })
    : children;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {(label || labelAside) && (
        <div className="flex items-center justify-between gap-2">
          {label && (
            <Label htmlFor={id}>
              {label}
              {required && (
                <span aria-hidden className="ml-0.5 text-destructive">
                  *
                </span>
              )}
            </Label>
          )}
          {labelAside}
        </div>
      )}
      {control}
      {description && !error && (
        <p id={descId} className="text-xs text-muted-foreground">
          {description}
        </p>
      )}
      <FieldError id={errId} message={error} />
    </div>
  );
}

export function FieldError({ message, id }: { message?: string; id?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
      {message}
    </p>
  );
}

/** Reads a (possibly nested, dotted) error message from react-hook-form errors. */
export function errorAt<T extends FieldValues>(errors: FieldErrors<T>, name: string): string | undefined {
  let cur: unknown = errors;
  for (const key of name.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  const msg = cur && typeof cur === 'object' ? (cur as { message?: unknown }).message : undefined;
  return typeof msg === 'string' ? msg : undefined;
}

/**
 * Maps API validation issues (400 `details: {path, message}[]`) onto form fields.
 * Returns true when at least one field error was applied.
 */
export function applyApiErrors<T extends FieldValues>(
  err: unknown,
  setError: UseFormSetError<T>,
  options: { fields?: readonly string[]; pathPrefix?: string } = {},
): boolean {
  if (!(err instanceof ApiError) || err.status !== 400) return false;
  let applied = false;
  for (const issue of err.fieldIssues) {
    let path = issue.path;
    if (options.pathPrefix && path.startsWith(`${options.pathPrefix}.`)) path = path.slice(options.pathPrefix.length + 1);
    if (!path || (options.fields && !options.fields.includes(path))) continue;
    setError(path as Path<T>, { type: 'server', message: issue.message });
    applied = true;
  }
  return applied;
}
