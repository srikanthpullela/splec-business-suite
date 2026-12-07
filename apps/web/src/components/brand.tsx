import { cn } from '@/lib/utils';

/** The Splec mark: an abstract "S" ribbon in a rounded tile. Original artwork. */
export function SplecMark({ className, title = 'Splec' }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label={title} className={cn('size-8 shrink-0', className)}>
      <defs>
        <linearGradient id="splec-mark-g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#7c5cff" />
          <stop offset="1" stopColor="#4326c9" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#splec-mark-g)" />
      <path
        d="M20 22.5c0-3.6 2.9-6.5 6.5-6.5H44v9H29.5a1 1 0 0 0 0 2h8C42.6 27 46 30.4 46 34.5v7c0 3.6-2.9 6.5-6.5 6.5H20v-9h14.5a1 1 0 0 0 0-2h-8C22.9 37 20 34.1 20 30.5v-8z"
        fill="#fff"
      />
      <circle cx="46" cy="18" r="4" fill="#c4b5fd" />
    </svg>
  );
}

export function SplecLogo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <SplecMark className="size-7" />
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-tight">Splec</span>
          <span className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Business Suite</span>
        </span>
      )}
    </span>
  );
}
