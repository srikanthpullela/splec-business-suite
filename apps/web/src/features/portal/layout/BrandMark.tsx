import { useState } from 'react';
import { cn, initials } from '@/lib/utils';
import type { PortalCompanyDto } from '@splec/shared';

/** Company logo, or a monogram tile in the brand colour when there is no logo (or it fails to load). */
export function BrandMark({ company, className }: { company: PortalCompanyDto; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (company.logoUrl && !failed) {
    return (
      <span className={cn('flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-white', className)}>
        <img src={company.logoUrl} alt={`${company.name} logo`} className="size-full object-contain p-1" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn('flex size-9 shrink-0 select-none items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground shadow-xs', className)}
    >
      {initials(company.name)}
    </span>
  );
}
