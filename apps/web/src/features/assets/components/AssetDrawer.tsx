import { useCallback, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ArrowRightLeft, Handshake, Pencil, Trash, Undo2 } from 'lucide-react';
import { enumLabel, type AssetDetailDto } from '@splec/shared';
import { Avatar } from '@/components/ui/avatar';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { AttachmentsField } from '@/features/attachments/components/AttachmentsField';
import { todayLocal } from '@/features/finance/utils';
import { useAsset, useAssetFiles, useDeleteAsset } from '../api';
import { CATEGORY_ICONS, durationText, warrantyInfo } from '../meta';
import { AssetDialog } from './AssetDialog';
import { AssignAssetDialog, ReturnAssetDialog } from './AssetHandoverDialogs';

/** URL-synced drawer state: `?asset=<id>` opens the drawer. */
export function useAssetDrawer() {
  const [sp, setSp] = useSearchParams();
  const assetId = sp.get('asset');
  const open = useCallback((id: string) => setSp((p) => (p.set('asset', id), p)), [setSp]);
  const close = useCallback(() => setSp((p) => (p.delete('asset'), p)), [setSp]);
  return { assetId, open, close };
}

export function AssetDrawer() {
  const { assetId, close } = useAssetDrawer();
  return (
    <Sheet open={!!assetId} onOpenChange={(o) => !o && close()}>
      <SheetContent size="lg" aria-describedby={undefined}>
        {assetId && <AssetDrawerContent key={assetId} id={assetId} onClose={close} />}
      </SheetContent>
    </Sheet>
  );
}

function AssetDrawerContent({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useAsset(id);
  if (q.isLoading)
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading asset</SheetTitle>
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-2 h-6 w-3/4" />
        </SheetHeader>
        <SheetBody className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full" />
        </SheetBody>
      </>
    );
  if (!q.data)
    return (
      <>
        <SheetHeader>
          <SheetTitle>Asset unavailable</SheetTitle>
        </SheetHeader>
        <SheetBody>
          {isApiError(q.error) && q.error.status === 404 ? (
            <EmptyState title="Asset not found" description="It may have been deleted." compact />
          ) : (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
          )}
        </SheetBody>
      </>
    );
  return <AssetDetail asset={q.data} onClose={onClose} />;
}

function AssetDetail({ asset, onClose }: { asset: AssetDetailDto; onClose: () => void }) {
  const { can } = useAuth();
  const manage = can('assets.manage');
  const files = useAssetFiles(asset.id);
  const del = useDeleteAsset();
  const [dialog, setDialog] = useState<'edit' | 'assign' | 'return' | 'delete' | null>(null);
  const Icon = CATEGORY_ICONS[asset.category];
  const today = todayLocal();
  const warranty = warrantyInfo(asset.warrantyUntil, today);
  const available = asset.status !== 'RETIRED' && asset.status !== 'LOST';
  const subtitle = [asset.brand, asset.model].filter(Boolean).join(' ');

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2 pr-8 text-xs text-muted-foreground">
          <Icon className="size-4" aria-hidden />
          <span className="font-mono font-medium text-foreground">{asset.tag}</span>
          <span aria-hidden>·</span>
          <span>{enumLabel(asset.category)}</span>
          <StatusBadge status={asset.status} className="ml-1" />
        </div>
        <SheetTitle className="pr-8 font-display text-xl">{asset.name}</SheetTitle>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </SheetHeader>

      <SheetBody className="space-y-6">
        <div className="rounded-lg border bg-subtle p-4">
          {asset.assignedTo ? (
            <div className="flex flex-wrap items-center gap-3">
              <Avatar name={asset.assignedTo.name} src={asset.assignedTo.avatarUrl} size="lg" />
              <div className="min-w-48 flex-1">
                <p className="font-medium">With {asset.assignedTo.name}</p>
                <p className="text-sm text-muted-foreground">
                  Since {formatDate(asset.assignedOn)}
                  {durationText(asset.assignedOn!, today) && ` · ${durationText(asset.assignedOn!, today)}`}
                </p>
              </div>
              {manage && (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setDialog('assign')}>
                    <ArrowRightLeft /> Hand over
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setDialog('return')}>
                    <Undo2 /> Take back
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-48 flex-1">
                <p className="font-medium">Nobody has it</p>
                <p className="text-sm text-muted-foreground">
                  {available ? `${enumLabel(asset.status)}${asset.location ? ` · ${asset.location}` : ''}` : `Marked ${enumLabel(asset.status).toLowerCase()}. Edit it to put it back in stock.`}
                </p>
              </div>
              {manage && available && (
                <Button size="sm" onClick={() => setDialog('assign')}>
                  <Handshake /> Give to someone
                </Button>
              )}
            </div>
          )}
        </div>

        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <Detail label="Serial number">{asset.serialNumber && <span className="font-mono">{asset.serialNumber}</span>}</Detail>
          <Detail label="Location">{asset.location}</Detail>
          <Detail label="Purchased">{asset.purchaseDate && formatDate(asset.purchaseDate)}</Detail>
          <Detail label="Cost">{asset.purchaseCost && <span className="tabular-nums">{formatCurrency(asset.purchaseCost, asset.currency)}</span>}</Detail>
          <Detail label="Vendor">{asset.vendor}</Detail>
          <Detail label="Warranty until">
            {asset.warrantyUntil && (
              <span className="flex flex-wrap items-center gap-x-2">
                {formatDate(asset.warrantyUntil)}
                {warranty && (
                  <span className={cn('text-xs', warranty.tone === 'over' ? 'text-muted-foreground' : warranty.tone === 'soon' ? 'font-medium text-warning' : 'text-success')}>
                    {warranty.text}
                  </span>
                )}
              </span>
            )}
          </Detail>
        </dl>

        {asset.notes && (
          <Section title="Notes">
            <p className="whitespace-pre-wrap text-sm">{asset.notes}</p>
          </Section>
        )}

        <Section title={asset.attachments.length ? `Photos and documents (${asset.attachments.length})` : 'Photos and documents'}>
          <AttachmentsField
            attachments={asset.attachments}
            target={{ assetId: asset.id }}
            canAdd={manage}
            onAdded={files.added}
            onRemoved={files.removed}
            emptyText="No photos or documents yet."
          />
        </Section>

        <Section title="History">
          {asset.assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody has had it yet.</p>
          ) : (
            <ol className="space-y-3">
              {asset.assignments.map((a) => (
                <li key={a.id} className="flex gap-3">
                  <Avatar name={a.member?.name ?? 'Former member'} src={a.member?.avatarUrl} size="sm" className="mt-0.5" />
                  <div className="min-w-0 text-sm">
                    <p>
                      <span className="font-medium">{a.member?.name ?? 'Former member'}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {formatDate(a.assignedOn)} – {a.returnedOn ? formatDate(a.returnedOn) : 'now'}
                        {durationText(a.assignedOn, a.returnedOn ?? today) && ` (${durationText(a.assignedOn, a.returnedOn ?? today)})`}
                      </span>
                    </p>
                    {a.note && <p className="text-muted-foreground">“{a.note}”</p>}
                    {a.returnNote && <p className="text-muted-foreground">{isHandover(a.returnNote) ? a.returnNote : `Returned · “${a.returnNote}”`}</p>}
                    <p className="text-xs text-muted-foreground">
                      {a.assignedBy && `Given by ${a.assignedBy.name}`}
                      {a.returnedBy && !isHandover(a.returnNote) && ` · taken back by ${a.returnedBy.name}`}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <p className="text-xs text-muted-foreground">
            Added {formatDate(asset.createdAt)}
            {asset.createdBy && ` by ${asset.createdBy.name}`}
          </p>
        </Section>
      </SheetBody>

      <SheetFooter className="justify-between">
        {manage ? (
          <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDialog('delete')}>
            <Trash /> Delete
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          {manage && (
            <Button variant="outline" onClick={() => setDialog('edit')}>
              <Pencil /> Edit
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </SheetFooter>

      <AssetDialog open={dialog === 'edit'} onOpenChange={(o) => !o && setDialog(null)} asset={asset} />
      <AssignAssetDialog asset={asset} open={dialog === 'assign'} onOpenChange={(o) => !o && setDialog(null)} />
      <ReturnAssetDialog asset={asset} open={dialog === 'return'} onOpenChange={(o) => !o && setDialog(null)} />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        destructive
        title={`Delete ${asset.tag}?`}
        description="This removes the asset with its history, photos and documents. To keep the record, edit it and mark it retired instead."
        confirmLabel="Delete asset"
        onConfirm={async () => {
          try {
            await del.mutateAsync(asset.id);
            toast.success(`${asset.tag} deleted`);
            onClose();
          } catch (e) {
            toast.error("Couldn't delete the asset", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
    </>
  );
}

/** The API notes handovers as "Handed over to <name>" on the previous holder's row. */
const isHandover = (note: string | null) => !!note?.startsWith('Handed over to ');

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate">{children || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
