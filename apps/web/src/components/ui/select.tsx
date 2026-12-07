import { forwardRef, type SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn, splitLayoutClasses } from '@/lib/utils';
import { inputClasses } from './input';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options?: readonly SelectOption[];
  /** Renders a first, empty option (value ""). */
  placeholder?: string;
}

/** Styled native <select>: accessible, mobile-friendly and works with react-hook-form `register`. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(({ className, options, placeholder, children, ...props }, ref) => {
  const { outer, inner } = splitLayoutClasses(className);
  return (
  <div className={cn('relative w-full', outer)}>
    <select ref={ref} className={cn(inputClasses, 'w-full appearance-none pr-9', inner)} {...props}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options?.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
      {children}
    </select>
    <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
  </div>
  );
});
Select.displayName = 'Select';

/** Builds options from an enum array, e.g. `enumOptions(PROJECT_STATUSES)`. */
export function enumOptions<T extends string>(values: readonly T[], label: (v: T) => string): SelectOption[] {
  return values.map((v) => ({ value: v, label: label(v) }));
}
