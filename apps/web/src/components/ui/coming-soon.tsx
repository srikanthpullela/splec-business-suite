import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router';
import { Construction, Hammer } from 'lucide-react';
import { Badge } from './badge';
import { Button } from './button';
import { Card } from './card';
import { PageHeader } from './page-header';

export interface ComingSoonProps {
  title: string;
  description?: ReactNode;
  phase?: number;
  icon?: ComponentType<{ className?: string }>;
  /** Show a "Back to dashboard" action. */
  showBack?: boolean;
}

/** Honest "not available yet" panel — never shows fake data. */
export function ComingSoon({ title, description, phase, icon: Icon = Construction, showBack = true }: ComingSoonProps) {
  return (
    <Card className="mx-auto flex max-w-xl flex-col items-center gap-4 px-6 py-14 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary-soft-foreground">
        <Icon className="size-7" />
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-center gap-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          {phase !== undefined && <Badge variant="neutral">Phase {phase}</Badge>}
        </div>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">
          {description ??
            (phase !== undefined
              ? `${title} is planned for Phase ${phase} and isn't available yet.`
              : `${title} isn't available yet.`)}
        </p>
      </div>
      {showBack && (
        <Button asChild variant="outline" size="sm">
          <Link to="/dashboard">Back to dashboard</Link>
        </Button>
      )}
    </Card>
  );
}

/** Minimal placeholder used while a module page is being built. */
export function ModulePlaceholder({ title, description }: { title: string; description?: string }) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <Card className="flex items-center gap-3 border-dashed px-5 py-6 text-sm text-muted-foreground">
        <Hammer className="size-4 shrink-0" />
        This module is being built and will appear here shortly.
      </Card>
    </>
  );
}
