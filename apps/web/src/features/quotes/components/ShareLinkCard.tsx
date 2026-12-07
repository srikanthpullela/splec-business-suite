import { useState } from 'react';
import { toast } from 'sonner';
import { Ban, Link2, RefreshCw } from 'lucide-react';
import type { QuotationDetailDto } from '@splec/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { todayLocal } from '@/features/finance/utils';
import { apiErrorMessage } from '@/lib/api';
import { formatDateTime, formatRelative, pluralize } from '@/lib/utils';
import { useCreateShareLink, useRevokeShareLink } from '../api';
import { CopyField } from './SendQuotationDialog';

/** Public approval link: status, views, copy / regenerate / revoke. */
export function ShareLinkCard({ quotation, canShare }: { quotation: QuotationDetailDto; canShare: boolean }) {
  const create = useCreateShareLink();
  const revoke = useRevokeShareLink();
  const [confirm, setConfirm] = useState<'regenerate' | 'revoke' | null>(null);
  const link = quotation.shareLink;
  const expired = !!link?.expiresAt && new Date(link.expiresAt) <= new Date();
  const validityOver = quotation.status === 'EXPIRED' || quotation.validUntil < todayLocal();

  const regenerate = () =>
    create
      .mutateAsync(quotation.id)
      .then(() => toast.success('New link created', { description: 'The previous link no longer works.' }))
      .catch((e) => {
        toast.error("Couldn't create a link", { description: apiErrorMessage(e) });
        throw e;
      });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <Link2 className="size-4 text-muted-foreground" /> Client link
        </CardTitle>
        {link && (
          <Badge variant={link.active ? 'success' : 'neutral'}>
            {link.active ? 'Active' : link.revokedAt ? 'Revoked' : 'Expired'}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {quotation.status === 'DRAFT' ? (
          <p className="text-muted-foreground">
            A secure link for the client is created when you send the quotation.
          </p>
        ) : !link ? (
          <p className="text-muted-foreground">No link has been shared yet.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1">
              <span className="text-muted-foreground">Views</span>
              <span className="text-right tabular-nums">{pluralize(link.viewCount, 'view')}</span>
              <span className="text-muted-foreground">Last viewed</span>
              <span
                className="text-right"
                title={link.lastViewedAt ? formatDateTime(link.lastViewedAt) : undefined}
              >
                {link.lastViewedAt ? formatRelative(link.lastViewedAt) : 'Not yet'}
              </span>
              {link.expiresAt && (
                <>
                  <span className="text-muted-foreground">{expired ? 'Expired' : 'Expires'}</span>
                  <span className="text-right">{formatDateTime(link.expiresAt)}</span>
                </>
              )}
            </div>
            {link.active && link.url && <CopyField value={link.url} />}
            {link.active && !link.url && canShare && (
              <p className="text-xs text-muted-foreground">
                This link can't be shown again — create a new one to copy it.
              </p>
            )}
            {link.active && !canShare && (
              <p className="text-xs text-muted-foreground">
                Only people who can send quotations can copy or manage the link.
              </p>
            )}
          </>
        )}
        {canShare && quotation.status !== 'DRAFT' && !validityOver && !quotation.isSuperseded && (
          <div className="flex flex-wrap gap-2 pt-1">
            {link?.active ? (
              <>
                <Button variant="outline" size="sm" onClick={() => setConfirm('regenerate')}>
                  <RefreshCw className="size-3.5" /> Regenerate
                </Button>
                <Button variant="outline" size="sm" onClick={() => setConfirm('revoke')}>
                  <Ban className="size-3.5" /> Revoke
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                size="sm"
                loading={create.isPending}
                onClick={() => regenerate().catch(() => undefined)}
              >
                <Link2 className="size-3.5" /> Create link
              </Button>
            )}
          </div>
        )}
        {quotation.status === 'EXPIRED' && (
          <p className="text-xs text-muted-foreground">
            The validity has ended — revise the quotation to share an updated version.
          </p>
        )}
      </CardContent>

      <ConfirmDialog
        open={confirm === 'regenerate'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Create a new link?"
        description="The current link stops working immediately. Share the new link with the client."
        confirmLabel="Create new link"
        onConfirm={regenerate}
      />
      <ConfirmDialog
        open={confirm === 'revoke'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Revoke the client link?"
        description="Anyone opening the link will see that it is no longer valid. You can create a new link later."
        confirmLabel="Revoke link"
        destructive
        onConfirm={() =>
          revoke
            .mutateAsync(quotation.id)
            .then(() => toast.success('Link revoked'))
            .catch((e) => {
              toast.error("Couldn't revoke the link", { description: apiErrorMessage(e) });
              throw e;
            })
        }
      />
    </Card>
  );
}
