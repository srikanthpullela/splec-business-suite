import { Link } from 'react-router';
import { ShieldX } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function ForbiddenState({
  title = "You don't have access to this page",
  description = 'Your role doesn’t include permission to view this area. If you think you should have access, ask a company admin to update your role.',
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="flex min-h-[55vh] flex-col items-center justify-center gap-4 px-4 text-center" role="alert">
      <div className="flex size-14 items-center justify-center rounded-2xl border bg-subtle text-muted-foreground shadow-xs">
        <ShieldX className="size-7" />
      </div>
      <div className="max-w-md space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Error 403</p>
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Button asChild variant="outline" size="sm">
        <Link to="/dashboard">Go to dashboard</Link>
      </Button>
    </div>
  );
}

export default function ForbiddenPage() {
  return <ForbiddenState />;
}
