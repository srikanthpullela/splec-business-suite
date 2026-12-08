import { useId } from 'react';
import { cn } from '@/lib/utils';

/** "elqyra" wordmark from the official logo (elqyra.com/assets/elqyra-logo.svg), drawn at translate(60 34). */
const WORDMARK =
  'M10.73 0.50L10.73 0.50Q6.10 0.50 3.67-2.35Q1.23-5.20 1.23-10.03L1.23-10.03Q1.23-13.27 2.32-15.60Q3.40-17.93 5.52-19.22Q7.63-20.50 10.70-20.50L10.70-20.50Q15.07-20.50 17.38-17.82Q19.70-15.13 19.70-9.93L19.70-9.93L19.70-8.83L6.07-8.83Q6.23-6.20 7.43-4.63Q8.63-3.07 10.77-3.07L10.77-3.07Q12.40-3.07 13.40-4.03Q14.40-5 14.77-6.40L14.77-6.40L19.47-6.40Q19.13-4.53 18.10-2.97Q17.07-1.40 15.25-0.45Q13.43 0.50 10.73 0.50ZM6.07-12.03L6.07-12.03L14.90-12.03Q14.77-14.43 13.68-15.77Q12.60-17.10 10.67-17.10L10.67-17.10Q8.70-17.10 7.52-15.82Q6.33-14.53 6.07-12.03ZM29.50 0L24.20 0Q23.30-1.03 22.90-2.37Q22.50-3.70 22.50-5.97L22.50-5.97L22.50-26.67L27.47-26.67L27.47-6.50Q27.47-3.93 28.03-2.55Q28.60-1.17 29.50-0.20L29.50-0.20L29.50 0ZM49.67 6.67L44.73 6.67L44.73-2.27L43.93-2.27Q43.20-1.03 41.95-0.30Q40.70 0.43 38.70 0.43L38.70 0.43Q36.07 0.43 34.28-0.87Q32.50-2.17 31.60-4.53Q30.70-6.90 30.70-9.97L30.70-9.97Q30.70-13.07 31.60-15.42Q32.50-17.77 34.27-19.10Q36.03-20.43 38.73-20.43L38.73-20.43Q40.97-20.43 42.32-19.55Q43.67-18.67 44.33-17.40L44.33-17.40L45.13-17.40L45.13-20L49.67-20L49.67 6.67ZM40.03-3.17L40.03-3.17Q42.20-3.17 43.47-5.03Q44.73-6.90 44.73-10L44.73-10Q44.73-13.13 43.47-14.98Q42.20-16.83 40.03-16.83L40.03-16.83Q38.07-16.83 36.95-15.10Q35.83-13.37 35.83-10L35.83-10Q35.83-6.63 36.95-4.90Q38.07-3.17 40.03-3.17ZM60.30 6.67L55.13 6.67L55.13 6.57Q56 5.17 57 3.32Q58 1.47 58.77-0.27L58.77-0.27L51.80-19.80L51.80-20L56.70-20L59.20-13Q59.63-11.70 60.10-10.25Q60.57-8.80 61-6.57L61-6.57L61.80-6.57Q62.27-8.80 62.72-10.25Q63.17-11.70 63.63-13L63.63-13L66.13-20L70.77-20L70.77-19.80L64.43-2.50Q63.30 0.67 62.20 3.02Q61.10 5.37 60.30 6.67L60.30 6.67ZM77.87 0L72.90 0L72.90-20L77.40-20L77.40-16.40L78.20-16.40Q78.40-17.37 78.93-18.23Q79.47-19.10 80.60-19.65Q81.73-20.20 83.67-20.20L83.67-20.20L84.63-20.20L84.63-15.70L83.27-15.70Q80.40-15.70 79.13-14.23Q77.87-12.77 77.87-9.80L77.87-9.80L77.87 0ZM93.50 0.43L93.50 0.43Q90.77 0.43 88.97-0.92Q87.17-2.27 86.28-4.62Q85.40-6.97 85.40-10.03L85.40-10.03Q85.40-13.17 86.30-15.50Q87.20-17.83 89.00-19.13Q90.80-20.43 93.50-20.43L93.50-20.43Q95.63-20.43 96.98-19.58Q98.33-18.73 99.00-17.40L99.00-17.40L99.80-17.40L99.80-20L104.37-20L104.37 0L99.80 0L99.80-2.60L99.00-2.60Q98.33-1.37 97.00-0.47Q95.67 0.43 93.50 0.43ZM94.73-3.17L94.73-3.17Q96.87-3.17 98.15-5.03Q99.43-6.90 99.43-10L99.43-10Q99.43-13.13 98.15-14.98Q96.87-16.83 94.73-16.83L94.73-16.83Q92.73-16.83 91.62-15.10Q90.50-13.37 90.50-10L90.50-10Q90.50-6.63 91.62-4.90Q92.73-3.17 94.73-3.17Z';

/** Unique, selector-safe id so several marks on one page don't share gradient definitions. */
function useSvgId(prefix: string) {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

/** The Elqyra tile (48×48 user units). Under a `.dark` scope it gets the white-logo edge stroke. */
function MarkShapes({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-tile`} x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0A2E38" />
          <stop offset=".55" stopColor="#0F4A52" />
          <stop offset="1" stopColor="#1F8C7E" />
        </linearGradient>
        <linearGradient id={`${id}-bar`} x1="11" y1="0" x2="25" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2FA897" />
          <stop offset="1" stopColor="#6EE0C8" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill={`url(#${id}-tile)`} />
      <rect x=".5" y=".5" width="47" height="47" rx="11.5" fill="none" strokeOpacity=".18" className="stroke-transparent dark:stroke-white" />
      <path d="M15 13h19l-2.4 5H12.6z" fill="#fff" />
      <path d="M13.8 21.5h11l-2.4 5h-11z" fill={`url(#${id}-bar)`} />
      <path d="M12.6 30h19l-2.4 5H10.2z" fill="#fff" fillOpacity=".92" />
      <circle cx="31" cy="24" r="2.8" fill="#7FF0D8" />
    </>
  );
}

/** The Elqyra mark. Pass `decorative` when visible text next to it already says "Elqyra". */
export function ElqyraMark({ className, title = 'Elqyra', decorative = false }: { className?: string; title?: string; decorative?: boolean }) {
  const id = useSvgId('elqyra-mark');
  return (
    <svg
      viewBox="0 0 48 48"
      className={cn('size-8 shrink-0', className)}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': title })}
    >
      <MarkShapes id={id} />
    </svg>
  );
}

const LOGO_HEIGHT = { sm: 'h-6', md: 'h-7', lg: 'h-9' } as const;

/**
 * The official lockup: mark + "elqyra" wordmark. The wordmark is petrol on light surfaces and white
 * inside any `.dark` scope (dark theme, the night sidebar, the auth brand panel).
 */
export function ElqyraLogo({
  className,
  size = 'md',
  descriptor = false,
}: {
  className?: string;
  size?: keyof typeof LOGO_HEIGHT;
  /** Adds a subtle "Business Suite" label after the lockup. */
  descriptor?: boolean;
}) {
  const id = useSvgId('elqyra-logo');
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <svg viewBox="0 0 166 48" role="img" aria-label="Elqyra" className={cn('aspect-[166/48] w-auto shrink-0', LOGO_HEIGHT[size])}>
        <MarkShapes id={id} />
        <path transform="translate(60 34)" fill="currentColor" className="text-[#0F3B45] dark:text-white" d={WORDMARK} />
      </svg>
      {descriptor && (
        <span className="border-l border-current/20 pl-3 text-[11px] font-medium uppercase leading-none tracking-[0.16em] text-muted-foreground">
          Business Suite
        </span>
      )}
    </span>
  );
}
