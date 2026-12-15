import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileText, ImageOff, LoaderCircle, Paperclip, X } from 'lucide-react';
import { toast } from 'sonner';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, isImageType, type AttachmentDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { modKey } from '@/components/ui/kbd';
import { Spinner } from '@/components/ui/spinner';
import { apiErrorMessage } from '@/lib/api';
import { downloadProtectedFile, filesFrom, formatBytes, openProtectedFile, protectedObjectUrl } from '@/lib/files';
import { cn, formatDateTime } from '@/lib/utils';
import { deleteAttachment, isAttachable, uploadAttachment, type AttachmentTarget } from '../api';

const pad = (n: number) => String(n).padStart(2, '0');

/** Pasted screenshots arrive as "image.png"; name them like macOS does so several stay distinguishable. */
function nameScreenshot(file: File, index: number): File {
  if (file.name && !/^image\.(png|jpe?g|gif|webp)$/i.test(file.name)) return file;
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} at ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1];
  return new File([file], `Screenshot ${stamp}${index ? ` (${index + 1})` : ''}.${ext}`, { type: file.type, lastModified: file.lastModified });
}

export interface AttachmentsFieldProps {
  attachments: AttachmentDto[];
  /** Upload straight onto this ticket or expense; without it, files wait to be linked when the item is created. */
  target?: AttachmentTarget;
  canAdd: boolean;
  onAdded: (attachment: AttachmentDto) => void;
  onRemoved: (id: string) => void;
  /** True while files upload: don't submit the form until it is false again. */
  onUploadingChange?: (uploading: boolean) => void;
  emptyText?: string;
  className?: string;
}

/**
 * Screenshots and PDFs on a ticket or expense. Besides the button, files can be pasted (⌘V) or dropped
 * anywhere in the dialog or drawer around the field.
 */
export function AttachmentsField({ attachments, target, canAdd, onAdded, onRemoved, onUploadingChange, emptyText = 'No files attached.', className }: AttachmentsFieldProps) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<{ key: string; name: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const [viewing, setViewing] = useState<AttachmentDto | null>(null);
  const [removing, setRemoving] = useState<AttachmentDto | null>(null);
  const latest = useRef({ target, onAdded });
  latest.current = { target, onAdded };

  useEffect(() => onUploadingChange?.(uploading.length > 0), [uploading.length, onUploadingChange]);

  const add = useCallback(async (files: File[]) => {
    const accepted = files.filter(isAttachable);
    if (files.length && !accepted.length) {
      toast.error('Only images (PNG, JPEG, WebP, GIF) and PDFs can be attached');
      return;
    }
    await Promise.all(
      accepted.map(async (file) => {
        const key = Math.random().toString(36).slice(2);
        setUploading((u) => [...u, { key, name: file.name || 'Screenshot' }]);
        try {
          latest.current.onAdded(await uploadAttachment(file, latest.current.target));
        } catch (e) {
          toast.error(`Couldn't attach ${file.name || 'the screenshot'}`, { description: apiErrorMessage(e) });
        } finally {
          setUploading((u) => u.filter((x) => x.key !== key));
        }
      }),
    );
  }, []);

  // Paste or drop files anywhere in the surrounding dialog or drawer.
  useEffect(() => {
    if (!canAdd) return;
    let dragEnd: number | undefined;
    const inScope = (e: Event) => {
      const scope = ref.current?.closest('[role="dialog"]') ?? ref.current;
      return !!scope && e.target instanceof Node && scope.contains(e.target);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !inScope(e)) return;
      const files = filesFrom(e.clipboardData).filter(isAttachable);
      if (!files.length) return;
      e.preventDefault();
      void add(files.map(nameScreenshot));
    };
    const onDragOver = (e: DragEvent) => {
      if (!inScope(e) || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDragging(true);
      window.clearTimeout(dragEnd);
      dragEnd = window.setTimeout(() => setDragging(false), 200);
    };
    const onDrop = (e: DragEvent) => {
      if (e.defaultPrevented || !inScope(e)) return;
      const files = filesFrom(e.dataTransfer);
      if (!files.length) return;
      e.preventDefault();
      setDragging(false);
      void add(files);
    };
    document.addEventListener('paste', onPaste);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    return () => {
      window.clearTimeout(dragEnd);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
    };
  }, [canAdd, add]);

  const open = (a: AttachmentDto) => {
    if (isImageType(a.contentType)) setViewing(a);
    else openProtectedFile(a.url).catch((e) => toast.error("Couldn't open the file", { description: apiErrorMessage(e) }));
  };

  const busy = uploading.length > 0;
  return (
    <div ref={ref} className={cn('space-y-2', className)}>
      {attachments.length > 0 || busy ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2" aria-label="Attached files">
          {attachments.map((a) => (
            <li key={a.id}>
              <AttachmentTile attachment={a} onOpen={() => open(a)} onRemove={a.canDelete ? () => setRemoving(a) : undefined} />
            </li>
          ))}
          {uploading.map((u) => (
            <li key={u.key} className="flex aspect-[4/3] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed bg-subtle p-2 text-center text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              <span className="w-full truncate">{u.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        !canAdd && <p className="text-sm text-muted-foreground">{emptyText}</p>
      )}
      {canAdd && (
        <div
          className={cn(
            'flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground transition-colors',
            dragging && 'border-primary bg-primary-soft text-primary-soft-foreground',
          )}
        >
          <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
            <Paperclip /> Add files
          </Button>
          <span>
            {dragging ? 'Drop to attach' : `Or paste a screenshot (${modKey} V) or drop files here. Images and PDFs, up to ${ATTACHMENT_MAX_BYTES / 1024 / 1024}\u00a0MB.`}
          </span>
        </div>
      )}
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={ATTACHMENT_TYPES.join(',')}
        onChange={(e) => {
          void add([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <AttachmentViewer attachment={viewing} onClose={() => setViewing(null)} />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        destructive
        title={`Remove ${removing?.fileName ?? 'this file'}?`}
        confirmLabel="Remove"
        onConfirm={() =>
          deleteAttachment(removing!.id).then(
            () => onRemoved(removing!.id),
            (e) => {
              toast.error("Couldn't remove the file", { description: apiErrorMessage(e) });
              throw e;
            },
          )
        }
      />
    </div>
  );
}

function useObjectUrl(path: string | null) {
  const [state, setState] = useState<{ path: string; url?: string; failed?: boolean } | null>(null);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    protectedObjectUrl(path).then(
      (url) => alive && setState({ path, url }),
      () => alive && setState({ path, failed: true }),
    );
    return () => {
      alive = false;
    };
  }, [path]);
  return state?.path === path ? state : null;
}

function AttachmentTile({ attachment: a, onOpen, onRemove }: { attachment: AttachmentDto; onOpen: () => void; onRemove?: () => void }) {
  const image = isImageType(a.contentType);
  const file = useObjectUrl(image ? a.url : null);
  return (
    <div className="group relative overflow-hidden rounded-lg border bg-card shadow-xs">
      <button type="button" onClick={onOpen} title={`${a.fileName} · ${formatBytes(a.size)}`} className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-muted">
          {!image ? (
            <FileText className="size-7 text-muted-foreground" />
          ) : file?.url ? (
            <img src={file.url} alt={a.fileName} className="size-full object-cover" />
          ) : file?.failed ? (
            <ImageOff className="size-5 text-muted-foreground" />
          ) : (
            <span className="size-full animate-pulse bg-muted" />
          )}
        </span>
        <span className="block px-2 py-1.5">
          <span className="block truncate text-xs font-medium">{a.fileName}</span>
          <span className="block text-[11px] text-muted-foreground">{formatBytes(a.size)}</span>
        </span>
      </button>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${a.fileName}`}
          onClick={onRemove}
          className="absolute right-1 top-1 rounded-md bg-background/90 p-1 text-muted-foreground shadow-sm transition-opacity hover:text-destructive focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function AttachmentViewer({ attachment, onClose }: { attachment: AttachmentDto | null; onClose: () => void }) {
  const file = useObjectUrl(attachment?.url ?? null);
  const by = attachment?.uploadedBy?.name;
  return (
    <Dialog open={!!attachment} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{attachment?.fileName}</DialogTitle>
          <DialogDescription>
            {attachment && `${formatBytes(attachment.size)} · added ${by ? `by ${by} ` : ''}on ${formatDateTime(attachment.createdAt)}`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[70vh] min-h-48 items-center justify-center overflow-auto rounded-lg bg-muted/50">
          {file?.url ? (
            <img src={file.url} alt={attachment?.fileName ?? ''} className="max-h-[70vh] max-w-full object-contain" />
          ) : file?.failed ? (
            <p className="text-sm text-muted-foreground">This file is no longer available.</p>
          ) : (
            <Spinner />
          )}
        </div>
        {attachment && (
          <DialogFooter>
            <Button variant="outline" onClick={() => void downloadProtectedFile(attachment.url, attachment.fileName)}>
              <Download /> Download
            </Button>
            <Button variant="outline" onClick={() => void openProtectedFile(attachment.url)}>
              <ExternalLink /> Open in new tab
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
