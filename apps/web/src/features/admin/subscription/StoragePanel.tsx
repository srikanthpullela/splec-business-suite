import { Link } from 'react-router';
import { Bug, Clock, FileText, HardDrive, Lightbulb, MonitorSmartphone, Receipt, type LucideIcon } from 'lucide-react';
import type { StorageArea, StorageUsageDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, useSession } from '@/lib/auth';
import { formatBytes } from '@/lib/files';
import { cn } from '@/lib/utils';
import { useStorageUsage } from './api';

const AREAS: Record<StorageArea, { label: string; icon: LucideIcon }> = {
  documents: { label: 'Documents', icon: FileText },
  ideas: { label: 'Images in ideas', icon: Lightbulb },
  tickets: { label: 'Ticket screenshots', icon: Bug },
  expenses: { label: 'Expense receipts', icon: Receipt },
  assets: { label: 'Asset photos and invoices', icon: MonitorSmartphone },
  unsaved: { label: 'Unsaved uploads (removed after a day)', icon: Clock },
};

const percent = (s: StorageUsageDto) => (s.limit ? Math.min(100, (s.used / s.limit) * 100) : 0);
const toneOf = (pct: number) => (pct >= 95 ? 'danger' : pct >= 80 ? 'warning' : 'ok');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function UsageBar({ pct, label }: { pct: number; label: string }) {
  const tone = toneOf(pct);
  return (
    <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <div
        className={cn('h-full rounded-full', tone === 'danger' ? 'bg-destructive' : tone === 'warning' ? 'bg-warning' : 'bg-primary')}
        style={{ width: `${pct > 0 ? Math.max(pct, 1.5) : 0}%` }}
      />
    </div>
  );
}

function limitNote(s: StorageUsageDto) {
  if (s.limitSource === 'plan') return `Your plan includes ${formatBytes(s.limit)}.`;
  return s.planLimit === null
    ? `Your plan has no storage limit; this server allows ${formatBytes(s.limit)} per company.`
    : `Your plan includes ${formatBytes(s.planLimit)}; this server allows ${formatBytes(s.limit)} per company.`;
}

const fullWarning = (pct: number) =>
  toneOf(pct) === 'danger'
    ? 'Storage is full or nearly full: new uploads will be refused. Delete older versions or files you no longer need.'
    : toneOf(pct) === 'warning'
      ? 'Storage is filling up. Delete older versions or files you no longer need.'
      : null;

/** One line where people upload: what is left of the company's storage, with a link to the details. */
export function StorageSummary({ className }: { className?: string }) {
  const { can } = useAuth();
  const q = useStorageUsage();
  if (!q.data) return null;
  const s = q.data;
  const pct = percent(s);
  const warning = fullWarning(pct);
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card px-4 py-3 text-sm', warning && (toneOf(pct) === 'danger' ? 'border-destructive/50' : 'border-warning/50'), className)}>
      <HardDrive className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p>
          <span className="font-medium tabular-nums">{formatBytes(s.left)} left</span>{' '}
          <span className="text-muted-foreground">
            of {formatBytes(s.limit)} file storage · {formatBytes(s.used)} used, shared by everyone in the company
          </span>
        </p>
        <UsageBar pct={pct} label="Company file storage used" />
        {warning && <p className={cn('text-xs font-medium', toneOf(pct) === 'danger' ? 'text-destructive' : 'text-warning')}>{warning}</p>}
      </div>
      {can('subscription.view') && (
        <Link to="/settings/subscription#storage" className="shrink-0 text-sm font-medium text-primary hover:underline">
          See what uses it
        </Link>
      )}
    </div>
  );
}

/** The company's file storage in full: used and left, by area and by person. */
export function StoragePanel() {
  const company = useSession().tenant?.name ?? 'your company';
  const q = useStorageUsage();
  const s = q.data;
  const pct = s ? percent(s) : 0;
  const warning = fullWarning(pct);
  const areas = s?.byArea.filter((a) => a.bytes > 0) ?? [];
  return (
    <Card id="storage" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <HardDrive className="size-4" /> File storage
        </CardTitle>
        <CardDescription>One allowance for the whole of {company}, shared by all directors and staff. It isn&apos;t per person.</CardDescription>
      </CardHeader>
      <CardContent>
        {!s ? (
          <Skeleton className="h-40" />
        ) : (
          <div className="space-y-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-display text-2xl font-semibold tabular-nums">
                  {formatBytes(s.left)} <span className="text-base font-normal text-muted-foreground">left</span>
                </p>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {formatBytes(s.used)} of {formatBytes(s.limit)} used ({pct > 0 && pct < 1 ? '<1' : Math.round(pct)}%)
                </p>
              </div>
              <UsageBar pct={pct} label="Company file storage used" />
              {warning && <p className={cn('text-sm font-medium', toneOf(pct) === 'danger' ? 'text-destructive' : 'text-warning')}>{warning}</p>}
              <p className="text-xs text-muted-foreground">{limitNote(s)} Each file can be up to 10 MB.</p>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              <section>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">By area</h3>
                {areas.length ? (
                  <ul className="space-y-3">
                    {areas.map((a) => {
                      const { label, icon: Icon } = AREAS[a.area];
                      return (
                        <li key={a.area} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-3 text-sm">
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                              <span className="truncate">{label}</span>
                            </span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              {formatBytes(a.bytes)} · {plural(a.files, 'file')}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.max((a.bytes / s.used) * 100, 1.5)}%` }} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nothing stored yet.</p>
                )}
              </section>
              <section>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">By person</h3>
                {s.byPerson.length ? (
                  <ul className="space-y-2.5">
                    {s.byPerson.map((p, i) => (
                      <li key={p.member?.membershipId ?? `former-${i}`} className="flex items-center gap-3 text-sm">
                        <Avatar name={p.member?.name ?? 'Former member'} src={p.member?.avatarUrl} size="sm" />
                        <span className="min-w-0 flex-1 truncate">{p.member?.name ?? 'Former member'}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {formatBytes(p.bytes)} · {plural(p.files, 'file')}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No uploads yet.</p>
                )}
                <p className="mt-3 text-xs text-muted-foreground">Who uploaded the files. Everyone uses the same allowance.</p>
              </section>
            </div>
            <p className="text-xs text-muted-foreground">To free space, delete older document versions, or documents and attachments you no longer need.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
