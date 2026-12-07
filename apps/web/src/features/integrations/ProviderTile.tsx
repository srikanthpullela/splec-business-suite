import { cn } from '@/lib/utils';

/** Brand-neutral monogram tile in the provider's colour (no third-party logos are bundled). */
export function ProviderTile({ name, color, size = 'md', className }: { name: string; color: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const mono = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase();
  return (
    <span
      aria-hidden
      style={{ backgroundColor: color }}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-lg font-semibold tracking-tight text-white shadow-xs',
        size === 'sm' && 'size-7 text-[11px]',
        size === 'md' && 'size-10 text-sm',
        size === 'lg' && 'size-12 text-base',
        className,
      )}
    >
      {mono}
    </span>
  );
}

export const AUTH_TYPE_LABELS: Record<string, string> = {
  oauth2: 'OAuth 2.0',
  api_key: 'API key',
  webhook: 'Signed webhooks',
  none: 'File export',
};
