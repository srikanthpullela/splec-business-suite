import { RotateCw, ServerCrash, ShieldExclamationPoint, WifiOff } from 'lucide-react';
import { ApiError, apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from './button';

export interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
  compact?: boolean;
}

export function ErrorState({ error, onRetry, title, className, compact }: ErrorStateProps) {
  const status = error instanceof ApiError ? error.status : undefined;
  const Icon = status === 0 ? WifiOff : status === 403 ? ShieldExclamationPoint : ServerCrash;
  const heading =
    title ??
    (status === 0
      ? "Can't connect"
      : status === 403
        ? 'Access denied'
        : status === 404
          ? 'Not found'
          : "Couldn't load this");
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center justify-center gap-3 text-center', compact ? 'px-4 py-8' : 'px-6 py-14', className)}
    >
      <div className="flex size-12 items-center justify-center rounded-xl border border-destructive/20 bg-destructive/8 text-destructive">
        <Icon className="size-6" />
      </div>
      <div className="max-w-md space-y-1">
        <p className="text-sm font-semibold">{heading}</p>
        <p className="text-sm text-muted-foreground">{apiErrorMessage(error)}</p>
        {requestId && <p className="font-mono text-[11px] text-muted-foreground/70">Request ID: {requestId}</p>}
      </div>
      {onRetry && status !== 403 && status !== 404 && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RotateCw /> Try again
        </Button>
      )}
    </div>
  );
}
