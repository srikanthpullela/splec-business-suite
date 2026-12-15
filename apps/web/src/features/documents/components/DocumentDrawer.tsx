import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Download, ExternalLink, FileUp, Pencil, Trash } from 'lucide-react';
import type { DocumentDetailDto, DocumentVersionDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { downloadProtectedFile, formatBytes, openProtectedFile, protectedObjectUrl } from '@/lib/files';
import { formatDate, formatDateTime } from '@/lib/utils';
import { uploadVersion, useDeleteDocument, useDeleteVersion, useDocument, useDocumentFolders, useDocumentsChanged } from '../api';
import { documentIcon, documentTypeLabel, folderLabel, isPreviewImage, linkHost, opensInBrowser } from '../meta';
import { EditDocumentDialog } from './DocumentDialogs';

/** URL-synced drawer state: `?doc=<id>` opens the drawer. */
export function useDocumentDrawer() {
  const [sp, setSp] = useSearchParams();
  const documentId = sp.get('doc');
  const open = useCallback((id: string) => setSp((p) => (p.set('doc', id), p)), [setSp]);
  const close = useCallback(() => setSp((p) => (p.delete('doc'), p)), [setSp]);
  return { documentId, open, close };
}

/** Opens a file in a tab when the browser can show it, and downloads it otherwise. */
export async function openDocumentFile(path: string, fileName: string, contentType: string | null) {
  try {
    if (opensInBrowser(contentType)) await openProtectedFile(path);
    else await downloadProtectedFile(path, fileName);
  } catch (e) {
    toast.error("Couldn't open the file", { description: apiErrorMessage(e) });
  }
}

export function DocumentDrawer() {
  const { documentId, close } = useDocumentDrawer();
  return (
    <Sheet open={!!documentId} onOpenChange={(o) => !o && close()}>
      <SheetContent size="lg" aria-describedby={undefined}>
        {documentId && <DocumentDrawerContent key={documentId} id={documentId} onClose={close} />}
      </SheetContent>
    </Sheet>
  );
}

function DocumentDrawerContent({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useDocument(id);
  if (q.isLoading)
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading document</SheetTitle>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-2 h-6 w-2/3" />
        </SheetHeader>
        <SheetBody className="space-y-3">
          <Skeleton className="h-48 w-full" />
        </SheetBody>
      </>
    );
  if (!q.data)
    return (
      <>
        <SheetHeader>
          <SheetTitle>Document unavailable</SheetTitle>
        </SheetHeader>
        <SheetBody>
          {isApiError(q.error) && q.error.status === 404 ? (
            <EmptyState title="Document not found" description="It may have been deleted." compact />
          ) : (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
          )}
        </SheetBody>
      </>
    );
  return <DocumentDetail document={q.data} onClose={onClose} />;
}

function DocumentDetail({ document: d, onClose }: { document: DocumentDetailDto; onClose: () => void }) {
  const { can } = useAuth();
  const manage = can('documents.manage');
  const folders = useDocumentFolders();
  const changed = useDocumentsChanged();
  const del = useDeleteDocument();
  const delVersion = useDeleteVersion(d.id);
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null);
  const [removingVersion, setRemovingVersion] = useState<DocumentVersionDto | null>(null);
  const Icon = documentIcon(d);
  const link = d.kind === 'LINK';
  const folder = folderLabel(folders.data ?? [], d.folderId);

  const addVersion = async (file: File) => {
    setUploading(true);
    try {
      const saved = await uploadVersion(d.id, file, note.trim() || undefined);
      changed(saved);
      setNote('');
      toast.success(`Version ${saved.version} uploaded`);
    } catch (e) {
      toast.error("Couldn't upload the new version", { description: apiErrorMessage(e) });
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2 pr-8 text-xs text-muted-foreground">
          <Icon className="size-4" aria-hidden />
          <span className="font-medium text-foreground">{documentTypeLabel(d)}</span>
          {!link && d.size !== null && (
            <>
              <span aria-hidden>·</span>
              <span>{formatBytes(d.size)}</span>
              <span aria-hidden>·</span>
              <span>Version {d.version}</span>
            </>
          )}
          {link && d.url && (
            <>
              <span aria-hidden>·</span>
              <span>{linkHost(d.url)}</span>
            </>
          )}
        </div>
        <SheetTitle className="break-words pr-8 font-display text-xl">{d.name}</SheetTitle>
      </SheetHeader>

      <SheetBody className="space-y-6">
        {link ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-subtle p-4">
            <p className="min-w-0 flex-1 break-all text-sm text-muted-foreground">{d.url}</p>
            <Button asChild size="sm">
              <a href={d.url!} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> Open link
              </a>
            </Button>
          </div>
        ) : (
          <>
            {isPreviewImage(d.contentType) && d.fileUrl && <ImagePreview path={d.fileUrl} alt={d.name} />}
            <div className="flex flex-wrap gap-2">
              {opensInBrowser(d.contentType) && (
                <Button size="sm" onClick={() => void openDocumentFile(d.fileUrl!, d.fileName!, d.contentType)}>
                  <ExternalLink /> Open
                </Button>
              )}
              <Button
                size="sm"
                variant={opensInBrowser(d.contentType) ? 'outline' : 'default'}
                onClick={() => downloadProtectedFile(d.fileUrl!, d.fileName!).catch((e) => toast.error("Couldn't download the file", { description: apiErrorMessage(e) }))}
              >
                <Download /> Download
              </Button>
            </div>
          </>
        )}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <Detail label="Folder">{folder || 'Top level'}</Detail>
          {!link && <Detail label="File name">{d.fileName}</Detail>}
          <Detail label="Client">{d.client?.name}</Detail>
          <Detail label="Project">{d.project && `${d.project.code} · ${d.project.name}`}</Detail>
          <Detail label="Added">
            {formatDate(d.createdAt)}
            {d.createdBy && ` by ${d.createdBy.name}`}
          </Detail>
          <Detail label="Last changed">
            {formatDate(d.updatedAt)}
            {d.updatedBy && ` by ${d.updatedBy.name}`}
          </Detail>
        </dl>

        {d.description && (
          <Section title="Description">
            <p className="whitespace-pre-wrap text-sm">{d.description}</p>
          </Section>
        )}

        {!link && (
          <Section title={`Versions (${d.versions.length})`}>
            {manage && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3">
                <Input className="min-w-48 flex-1" aria-label="What changed (optional)" placeholder="What changed? (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                <Button size="sm" variant="outline" loading={uploading} onClick={() => input.current?.click()}>
                  <FileUp /> Upload new version
                </Button>
                <input
                  ref={input}
                  type="file"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void addVersion(file);
                  }}
                />
              </div>
            )}
            <ol className="divide-y rounded-lg border">
              {d.versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
                  <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground">v{v.number}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium" title={v.fileName}>
                      {v.fileName}
                      {v.number === d.version && <span className="ml-2 rounded bg-primary-soft px-1.5 py-0.5 text-[11px] font-medium text-primary-soft-foreground">Latest</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(v.size)} · {formatDateTime(v.createdAt)}
                      {v.uploadedBy && ` · ${v.uploadedBy.name}`}
                    </p>
                    {v.note && <p className="text-xs text-muted-foreground">“{v.note}”</p>}
                  </div>
                  <Button size="icon-sm" variant="ghost" aria-label={`Download version ${v.number}`} onClick={() => void openDocumentFile(v.fileUrl, v.fileName, v.contentType)}>
                    <Download />
                  </Button>
                  {manage && v.number !== d.version && (
                    <Button size="icon-sm" variant="ghost" aria-label={`Delete version ${v.number}`} className="text-muted-foreground hover:text-destructive" onClick={() => setRemovingVersion(v)}>
                      <Trash />
                    </Button>
                  )}
                </li>
              ))}
            </ol>
          </Section>
        )}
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

      <EditDocumentDialog open={dialog === 'edit'} onOpenChange={(o) => !o && setDialog(null)} document={d} />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        destructive
        title={`Delete “${d.name}”?`}
        description={link ? 'Only the link is removed; the document it points to stays where it is.' : `This deletes the file${d.versions.length > 1 ? ` and all ${d.versions.length} versions` : ''}. It can't be undone.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          try {
            await del.mutateAsync(d.id);
            toast.success(`“${d.name}” deleted`);
            onClose();
          } catch (e) {
            toast.error("Couldn't delete the document", { description: apiErrorMessage(e) });
            throw e;
          }
        }}
      />
      <ConfirmDialog
        open={!!removingVersion}
        onOpenChange={(o) => !o && setRemovingVersion(null)}
        destructive
        title={`Delete version ${removingVersion?.number}?`}
        description={removingVersion ? `${removingVersion.fileName} · ${formatBytes(removingVersion.size)}. The latest version stays.` : undefined}
        confirmLabel="Delete version"
        onConfirm={() =>
          delVersion.mutateAsync(removingVersion!.number).then(
            () => toast.success(`Version ${removingVersion!.number} deleted`),
            (e) => {
              toast.error("Couldn't delete the version", { description: apiErrorMessage(e) });
              throw e;
            },
          )
        }
      />
    </>
  );
}

function ImagePreview({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    protectedObjectUrl(path).then((u) => alive && setUrl(u), () => alive && setUrl(null));
    return () => {
      alive = false;
    };
  }, [path]);
  return (
    <div className="flex max-h-80 items-center justify-center overflow-hidden rounded-lg border bg-muted">
      {url ? <img src={url} alt={alt} className="max-h-80 w-auto object-contain" /> : <Skeleton className="h-48 w-full" />}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{children || <span className="text-muted-foreground">—</span>}</dd>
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
