import { Link } from 'react-router';
import { ArrowRight, ExternalLink } from 'lucide-react';
import type { AuditLogDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatDateTime, formatRelative } from '@/lib/utils';

type Diff = Record<string, { from: unknown; to: unknown }>;

/** True when `changes` has the `{ field: { from, to } }` shape produced by AuditService.diff. */
export function asDiff(changes: unknown): Diff | null {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return null;
  const entries = Object.entries(changes as Record<string, unknown>);
  if (!entries.length) return null;
  const ok = entries.every(([, v]) => v !== null && typeof v === 'object' && !Array.isArray(v) && ('from' in v || 'to' in v));
  return ok ? (changes as Diff) : null;
}

export function entityLink(entityType: string, entityId: string | null): string | null {
  if (!entityId) return null;
  switch (entityType) {
    case 'project':
      return `/projects/${entityId}`;
    case 'client':
      return `/crm/clients/${entityId}`;
    case 'lead':
      return `/crm/leads/${entityId}`;
    case 'task':
      return `/tasks?task=${entityId}`;
    case 'invoice':
      return `/finance/invoices/${entityId}`;
    case 'membership':
    case 'employee':
      return `/people/employees/${entityId}`;
    default:
      return null;
  }
}

function Value({ v }: { v: unknown }) {
  if (v === null || v === undefined || v === '') return <span className="italic text-muted-foreground">empty</span>;
  if (typeof v === 'boolean') return <span>{v ? 'Yes' : 'No'}</span>;
  if (typeof v === 'object') return <code className="whitespace-pre-wrap break-all font-mono text-xs">{JSON.stringify(v, null, 2)}</code>;
  return <span className="break-words">{String(v)}</span>;
}

const humanize = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_.]/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

function Meta({ label, value, mono }: { label: string; value: string | null; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={mono ? 'break-all font-mono text-xs leading-5' : 'break-words'}>{value || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

export function AuditLogSheet({ log, onClose }: { log: AuditLogDto | null; onClose: () => void }) {
  const diff = log ? asDiff(log.changes) : null;
  const link = log ? entityLink(log.entityType, log.entityId) : null;
  return (
    <Sheet open={!!log} onOpenChange={(o) => !o && onClose()}>
      <SheetContent size="lg">
        {log && (
          <>
            <SheetHeader>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="font-mono">
                  {log.action}
                </Badge>
                <Badge variant="outline">{log.entityType}</Badge>
              </div>
              <SheetTitle className="pt-1">{log.summary || humanize(log.action)}</SheetTitle>
              <SheetDescription>
                {formatDateTime(log.createdAt)} · {formatRelative(log.createdAt)}
              </SheetDescription>
            </SheetHeader>
            <SheetBody className="space-y-6">
              <section className="flex items-center gap-3">
                <Avatar name={log.actorName ?? 'System'} size="md" />
                <div>
                  <p className="text-sm font-medium">{log.actorName ?? 'System'}</p>
                  <p className="text-xs text-muted-foreground">{log.actorUserId ? 'Performed this action' : 'Automated system action'}</p>
                </div>
                {link && (
                  <Link to={link} className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                    Open {log.entityType} <ExternalLink className="size-3.5" />
                  </Link>
                )}
              </section>

              <section>
                <h3 className="mb-2 text-sm font-semibold">Changes</h3>
                {diff ? (
                  <div className="overflow-hidden rounded-lg border">
                    <table className="w-full table-fixed text-sm">
                      <thead className="bg-subtle text-xs text-muted-foreground">
                        <tr>
                          <th className="w-1/4 px-3 py-2 text-left font-medium">Field</th>
                          <th className="px-3 py-2 text-left font-medium">From</th>
                          <th className="w-6" aria-hidden />
                          <th className="px-3 py-2 text-left font-medium">To</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {Object.entries(diff).map(([field, { from, to }]) => (
                          <tr key={field} className="align-top">
                            <td className="px-3 py-2 font-medium">{humanize(field)}</td>
                            <td className="bg-destructive/5 px-3 py-2 text-muted-foreground line-through decoration-destructive/40">
                              <Value v={from} />
                            </td>
                            <td className="py-2 text-muted-foreground">
                              <ArrowRight className="size-3.5" />
                            </td>
                            <td className="bg-success/5 px-3 py-2">
                              <Value v={to} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : log.changes !== null && log.changes !== undefined ? (
                  <pre className="max-h-80 overflow-auto rounded-lg border bg-subtle p-3 font-mono text-xs">{JSON.stringify(log.changes, null, 2)}</pre>
                ) : (
                  <p className="text-sm text-muted-foreground">No field-level changes were recorded for this event.</p>
                )}
              </section>

              <section>
                <h3 className="mb-1 text-sm font-semibold">Request</h3>
                <dl className="divide-y">
                  <Meta label="Entity ID" value={log.entityId} mono />
                  <Meta label="Request ID" value={log.requestId} mono />
                  <Meta label="IP address" value={log.ip} mono />
                  <Meta label="User agent" value={log.userAgent} />
                  <Meta label="Log ID" value={log.id} mono />
                </dl>
              </section>
            </SheetBody>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
