import { Link } from 'react-router';
import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function NotFoundPage() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border bg-subtle text-muted-foreground shadow-xs">
        <Compass className="size-7" />
      </div>
      <div className="max-w-md space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Error 404</p>
        <h1 className="text-lg font-semibold">We couldn’t find that page</h1>
        <p className="text-sm text-muted-foreground">
          The link may be broken or the page may have moved. Use search (⌘K) to jump to what you need.
        </p>
      </div>
      <div className="flex gap-2">
        <Button asChild size="sm">
          <Link to="/dashboard">Go to dashboard</Link>
        </Button>
        <Button variant="outline" size="sm" onClick={() => window.history.back()}>
          Go back
        </Button>
      </div>
    </div>
  );
}
