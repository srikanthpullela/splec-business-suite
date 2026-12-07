import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn, splitLayoutClasses } from '@/lib/utils';

export const inputClasses =
  'flex h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/20 file:border-0 file:bg-transparent file:text-sm file:font-medium';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Optional icon/adornment rendered inside the left edge. */
  leading?: ReactNode;
  /** Optional element rendered inside the right edge (e.g. a show-password button). */
  trailing?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, leading, trailing, type = 'text', ...props }, ref) => {
  if (!leading && !trailing) {
    return <input ref={ref} type={type} className={cn(inputClasses, className)} {...props} />;
  }
  return (
    <div className={cn('relative w-full', splitLayoutClasses(className).outer)}>
      {leading && (
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground [&_svg]:size-4">
          {leading}
        </span>
      )}
      <input
        ref={ref}
        type={type}
        className={cn(inputClasses, 'w-full', leading && 'pl-9', trailing && 'pr-10', splitLayoutClasses(className).inner)}
        {...props}
      />
      {trailing && <span className="absolute inset-y-0 right-1 flex items-center">{trailing}</span>}
    </div>
  );
});
Input.displayName = 'Input';
