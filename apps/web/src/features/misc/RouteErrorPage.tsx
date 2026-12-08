import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { Bug, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import NotFoundPage from './NotFoundPage';

/** Rendered by the router when a page throws while rendering or its code chunk fails to load. */
export default function RouteErrorPage() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  const message = error instanceof Error ? error.message : 'Unexpected error';
  const chunkError = /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(message);
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center" role="alert">
      <div className="flex size-14 items-center justify-center rounded-2xl border border-destructive/20 bg-destructive/8 text-destructive">
        <Bug className="size-7" />
      </div>
      <div className="max-w-md space-y-1.5">
        <h1 className="text-lg font-semibold">{chunkError ? 'A new version is available' : 'Something went wrong'}</h1>
        <p className="text-sm text-muted-foreground">
          {chunkError
            ? 'Elqyra was updated while you were using it. Reload to get the latest version.'
            : 'This page hit an unexpected error. Reloading usually fixes it; if not, please contact support.'}
        </p>
        {!chunkError && import.meta.env.DEV && (
          <pre className="mt-3 max-h-40 overflow-auto rounded-lg bg-muted p-3 text-left font-mono text-xs">{message}</pre>
        )}
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => window.location.reload()}>
          <RotateCw /> Reload
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to="/dashboard">Go to dashboard</Link>
        </Button>
      </div>
    </div>
  );
}
