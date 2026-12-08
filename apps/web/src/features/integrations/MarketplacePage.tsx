import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowRight, Bell, Blocks, Lock, Plug, Search, ShieldCheck } from 'lucide-react';
import { INTEGRATION_CATEGORIES, type IntegrationCatalogItemDto } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import { cn, pluralize } from '@/lib/utils';
import { useIntegrationCatalog } from './api';
import { AUTH_TYPE_LABELS, ProviderTile } from './ProviderTile';

const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(INTEGRATION_CATEGORIES.map((c) => [c.key, c.label]));

function howItWorks(p: IntegrationCatalogItemDto): string[] {
  if (p.key === 'webhooks') {
    return [
      'Add one or more HTTPS endpoints and choose which Elqyra events each one receives.',
      'Every delivery is a JSON POST signed with HMAC-SHA256 (X-Elqyra-Signature) so your server can verify it came from Elqyra.',
      'Failed deliveries are retried automatically with exponential backoff, and every attempt is logged.',
    ];
  }
  switch (p.authType) {
    case 'oauth2':
      return [`You will sign in to ${p.name} and approve access for your company.`, 'Elqyra stores the granted token encrypted and syncs on a schedule and via webhooks.'];
    case 'api_key':
      return [`You will paste an API key from your ${p.name} account.`, 'Elqyra validates the key, stores it encrypted and uses it only for this company.'];
    case 'webhook':
      return [`You will paste an incoming webhook URL from ${p.name}.`, 'Elqyra posts notifications to it when the events you choose happen.'];
    default:
      return [`Elqyra will generate files you can import into ${p.name}.`];
  }
}

function AvailabilityBadge({ p }: { p: IntegrationCatalogItemDto }) {
  if (p.availability === 'coming_soon') return <Badge variant="neutral">Coming soon</Badge>;
  return <Badge variant="success">{p.availability === 'beta' ? 'Beta' : 'Available'}</Badge>;
}

function ConnectionBadge({ p }: { p: IntegrationCatalogItemDto }) {
  if (p.lastError) return <Badge variant="danger" dot>Needs attention</Badge>;
  if (p.connected) return <Badge variant="success" dot>Connected{p.connectionCount > 1 ? ` · ${p.connectionCount}` : ''}</Badge>;
  return null;
}

export default function MarketplacePage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [search, setSearch] = useState('');
  const category = sp.get('category') ?? 'all';
  const openKey = sp.get('app');
  const catalog = useIntegrationCatalog();

  const items = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (catalog.data ?? [])
      .filter((p) => category === 'all' || p.category === category)
      .filter((p) => !term || [p.name, p.description, CATEGORY_LABEL[p.category], ...p.capabilities].some((s) => s?.toLowerCase().includes(term)))
      .sort((a, b) => Number(b.availability !== 'coming_soon') - Number(a.availability !== 'coming_soon') || Number(b.connected) - Number(a.connected));
  }, [catalog.data, category, search]);

  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of catalog.data ?? []) out[p.category] = (out[p.category] ?? 0) + 1;
    return out;
  }, [catalog.data]);

  const open = catalog.data?.find((p) => p.key === openKey) ?? null;
  const setParam = (key: string, value: string | null) =>
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: key === 'category' },
    );

  const availableCount = catalog.data?.filter((p) => p.availability !== 'coming_soon').length ?? 0;
  const connectedCount = catalog.data?.filter((p) => p.connected).length ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integration Marketplace"
        description="Use Elqyra's native modules or connect the tools you already use."
        actions={
          <Button variant="outline" onClick={() => navigate('/integrations/connected')}>
            <Plug /> Connected apps{connectedCount ? ` (${connectedCount})` : ''}
          </Button>
        }
      />

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-4 bg-gradient-to-br from-primary-soft/70 via-card to-card p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold tracking-tight">Use Elqyra's native modules or connect the tools you already use</h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              CRM, projects, tasks and invoicing work out of the box. Connectors marked <strong>Available</strong> work today; everything else is
              clearly labelled <strong>Coming soon</strong> — we never show a connection that doesn't exist.
            </p>
          </div>
          <div className="flex shrink-0 gap-6 text-sm">
            <div>
              <div className="text-2xl font-semibold tabular-nums">{catalog.data ? availableCount : '–'}</div>
              <div className="text-muted-foreground">available now</div>
            </div>
            <div>
              <div className="text-2xl font-semibold tabular-nums">{catalog.data ? catalog.data.length - availableCount : '–'}</div>
              <div className="text-muted-foreground">on the roadmap</div>
            </div>
          </div>
        </div>
      </Card>

      <div className="space-y-3">
        <Input
          leading={<Search className="size-4" />}
          placeholder="Search apps and capabilities…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md"
          aria-label="Search integrations"
        />
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Categories">
          {[{ key: 'all', label: 'All' }, ...INTEGRATION_CATEGORIES].map((c) => {
            const active = category === c.key;
            const n = c.key === 'all' ? catalog.data?.length : counts[c.key];
            return (
              <button
                key={c.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setParam('category', c.key === 'all' ? null : c.key)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:bg-subtle hover:text-foreground',
                )}
              >
                {c.label}
                {n ? <span className="ml-1 opacity-70">{n}</span> : null}
              </button>
            );
          })}
        </div>
      </div>

      {catalog.error ? (
        <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />
      ) : catalog.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <Skeleton key={i} className="h-48 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={Blocks} title="No apps match your search" description="Try a different keyword or category." action={<Button variant="outline" onClick={() => { setSearch(''); setParam('category', null); }}>Clear filters</Button>} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setParam('app', p.key)}
              className="group flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-xs transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <div className="flex items-start gap-3">
                <ProviderTile name={p.name} color={p.color} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{p.name}</span>
                    <AvailabilityBadge p={p} />
                  </div>
                  <div className="text-xs text-muted-foreground">{CATEGORY_LABEL[p.category]}</div>
                </div>
              </div>
              <p className="line-clamp-2 text-sm text-muted-foreground">{p.description}</p>
              <div className="flex flex-wrap gap-1">
                {p.capabilities.slice(0, 3).map((c) => (
                  <Badge key={c} variant="outline" className="font-normal">
                    {c}
                  </Badge>
                ))}
                {p.capabilities.length > 3 && <Badge variant="neutral">+{p.capabilities.length - 3}</Badge>}
              </div>
              <div className="mt-auto flex items-center justify-between pt-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Lock className="size-3" /> {AUTH_TYPE_LABELS[p.authType]}
                </span>
                <ConnectionBadge p={p} />
              </div>
            </button>
          ))}
        </div>
      )}

      <Sheet open={!!open} onOpenChange={(o) => !o && setParam('app', null)}>
        <SheetContent size="md">
          {open && (
            <>
              <SheetHeader>
                <div className="flex items-center gap-3">
                  <ProviderTile name={open.name} color={open.color} size="lg" />
                  <div className="min-w-0">
                    <SheetTitle>{open.name}</SheetTitle>
                    <SheetDescription>{CATEGORY_LABEL[open.category]}</SheetDescription>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  <AvailabilityBadge p={open} />
                  <ConnectionBadge p={open} />
                </div>
              </SheetHeader>
              <SheetBody className="space-y-6">
                <p className="text-sm">{open.description}</p>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Capabilities</h3>
                  <ul className="flex flex-wrap gap-1.5">
                    {open.capabilities.map((c) => (
                      <li key={c}>
                        <Badge variant="outline" className="font-normal">
                          {c}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </section>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">How it works</h3>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    {howItWorks(open).map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </section>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">What syncs</h3>
                  <p className="text-sm text-muted-foreground">
                    {open.key === 'webhooks'
                      ? 'Elqyra → your systems: CRM, project, task, invoice, payment, expense, team and integration events you select.'
                      : `${open.capabilities.join(', ')}.`}
                  </p>
                </section>
                <section className="space-y-2 rounded-lg border border-border bg-subtle p-3">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                    <ShieldCheck className="size-4 text-success" /> Security
                  </h3>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    <li>Credentials are encrypted per company (AES-256-GCM) and are never shown again after saving.</li>
                    <li>Only people with integration permissions can connect or disconnect apps.</li>
                    <li>Every connect, disconnect and configuration change is recorded in your audit log.</li>
                  </ul>
                </section>
                {open.lastError && (
                  <p className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-sm">
                    <span className="font-medium">Last error:</span> {open.lastError}
                  </p>
                )}
                {open.availability === 'coming_soon' && (
                  <p className="text-sm text-muted-foreground">
                    {open.name} isn't available yet. We list it so you can see what's on the roadmap — it can't be connected until the connector is built and tested.
                  </p>
                )}
              </SheetBody>
              <SheetFooter>
                {open.availability === 'coming_soon' ? (
                  <Button disabled variant="outline">
                    <Bell /> Notify me — coming soon
                  </Button>
                ) : open.key === 'webhooks' ? (
                  can('webhooks.manage') ? (
                    <Button onClick={() => navigate('/integrations/webhooks')}>
                      {open.connected ? 'Manage webhooks' : 'Connect'} <ArrowRight />
                    </Button>
                  ) : (
                    <p className="text-sm text-muted-foreground">Ask an admin with webhook permissions to set this up.</p>
                  )
                ) : (
                  // Beta connectors have their own setup page (Razorpay, GitHub, Jira).
                  <Button onClick={() => navigate(`/integrations/${open.key}`)}>
                    {open.connected ? 'Manage' : can('integrations.manage') ? 'Set up' : 'View details'} <ArrowRight />
                  </Button>
                )}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
      {catalog.data && (
        <p className="text-center text-xs text-muted-foreground">
          {pluralize(catalog.data.length, 'integration')} listed. Missing something? Use outgoing webhooks to connect any system today.
        </p>
      )}
    </div>
  );
}
