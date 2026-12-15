import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ChevronRight, Download, Ellipsis, ExternalLink, Folder, FolderOpen, FolderPlus, Link2, LoaderCircle, Pencil, Search, Trash, Upload } from 'lucide-react';
import { DOCUMENT_EXTENSIONS, type DocumentDto, type DocumentFolderDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { downloadProtectedFile, filesFrom, formatBytes } from '@/lib/files';
import { useDebouncedValue, useListParams } from '@/lib/hooks';
import { cn, formatDate } from '@/lib/utils';
import { StorageSummary } from '@/features/admin/subscription/StoragePanel';
import { uploadDocument, useDeleteDocument, useDeleteFolder, useDocumentFolders, useDocuments, useDocumentsChanged } from './api';
import { FolderDialog, LinkDialog } from './components/DocumentDialogs';
import { DocumentDrawer, openDocumentFile, useDocumentDrawer } from './components/DocumentDrawer';
import { documentIcon, documentTypeLabel, folderLabel, folderPath, linkHost } from './meta';

const ACCEPT = DOCUMENT_EXTENSIONS.map((e) => `.${e}`).join(',');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function DocumentsPage() {
  const { can } = useAuth();
  const manage = can('documents.manage');
  const [sp, setSp] = useSearchParams();
  const drawer = useDocumentDrawer();
  const folderId = sp.get('folder');
  const { params, setSearch, setPage, setPageSize, setSort } = useListParams({ sort: 'name' });
  const [search, setSearchInput] = useState(params.q ?? '');
  const debounced = useDebouncedValue(search, 300);
  useEffect(() => {
    if ((params.q ?? '') !== debounced) setSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const searching = !!params.q;

  const folders = useDocumentFolders();
  const all = folders.data ?? [];
  const path = folderPath(all, folderId);
  const current = path[path.length - 1] ?? null;
  const children = all.filter((f) => (f.parentId ?? null) === (folderId ?? null)).sort((a, b) => a.name.localeCompare(b.name));
  const list = useDocuments({ ...params, folderId: searching ? undefined : (folderId ?? 'root') });
  const changed = useDocumentsChanged();
  const deleteFolder = useDeleteFolder();
  const deleteDocument = useDeleteDocument();

  const [folderDialog, setFolderDialog] = useState<{ folder?: DocumentFolderDto } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [removingFolder, setRemovingFolder] = useState<DocumentFolderDto | null>(null);
  const [removingDocument, setRemovingDocument] = useState<DocumentDto | null>(null);
  const [uploads, setUploads] = useState<{ key: string; name: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const goTo = (id: string | null) => {
    setSearchInput('');
    setSp((p) => {
      if (id) p.set('folder', id);
      else p.delete('folder');
      p.delete('page');
      p.delete('q');
      return p;
    });
  };

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      const target = folderId;
      let done = 0;
      await Promise.all(
        files.map(async (file) => {
          const key = Math.random().toString(36).slice(2);
          setUploads((u) => [...u, { key, name: file.name || 'Document' }]);
          try {
            await uploadDocument(file, { folderId: target });
            done++;
          } catch (e) {
            toast.error(`Couldn't upload ${file.name || 'the file'}`, { description: apiErrorMessage(e) });
          } finally {
            setUploads((u) => u.filter((x) => x.key !== key));
          }
        }),
      );
      changed();
      if (done) toast.success(done === 1 ? `Uploaded ${files.length === 1 ? files[0].name : '1 file'}` : `Uploaded ${done} files`);
    },
    [folderId, changed],
  );

  // Drop or paste files anywhere on the page (outside dialogs and the drawer) to upload them here.
  useEffect(() => {
    if (!manage) return;
    let dragEnd: number | undefined;
    const outsideDialogs = (e: Event) => !(e.target instanceof Element && e.target.closest('[role="dialog"]'));
    const onDragOver = (e: DragEvent) => {
      if (!outsideDialogs(e) || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDragging(true);
      window.clearTimeout(dragEnd);
      dragEnd = window.setTimeout(() => setDragging(false), 200);
    };
    const onDrop = (e: DragEvent) => {
      if (!outsideDialogs(e)) return;
      const files = filesFrom(e.dataTransfer);
      if (!files.length) return;
      e.preventDefault();
      setDragging(false);
      void uploadFiles(files);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !outsideDialogs(e)) return;
      const files = filesFrom(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      void uploadFiles(files);
    };
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    document.addEventListener('paste', onPaste);
    return () => {
      window.clearTimeout(dragEnd);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
      document.removeEventListener('paste', onPaste);
    };
  }, [manage, uploadFiles]);

  const here = current?.name ?? 'Documents';
  const emptyHere = !searching && !children.length && !folders.isLoading;
  const actions = manage && (
    <>
      <Button variant="outline" onClick={() => setFolderDialog({})}>
        <FolderPlus className="size-4" /> New folder
      </Button>
      <Button variant="outline" onClick={() => setLinkOpen(true)}>
        <Link2 className="size-4" /> Add link
      </Button>
      <Button onClick={() => picker.current?.click()} loading={uploads.length > 0}>
        <Upload className="size-4" /> Upload
      </Button>
    </>
  );

  return (
    <>
      <PageHeader title="Documents" description="Contracts, policies, templates and other company files, in folders, with every version kept." actions={actions || undefined} />
      <input
        ref={picker}
        type="file"
        hidden
        multiple
        accept={ACCEPT}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          void uploadFiles(files);
        }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav aria-label="Folder" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm">
          {searching ? (
            <span className="text-muted-foreground">Search results in all folders</span>
          ) : (
            [{ id: null, name: 'Documents' } as const, ...path].map((f, i, arr) => (
              <Fragment key={f.id ?? 'root'}>
                {i > 0 && <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />}
                {i === arr.length - 1 ? (
                  <span className="font-medium" aria-current="page">
                    {f.name}
                  </span>
                ) : (
                  <button type="button" className="rounded px-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => goTo(f.id)}>
                    {f.name}
                  </button>
                )}
              </Fragment>
            ))
          )}
        </nav>
        <div className="w-full sm:w-80">
          <Input aria-label="Search documents" placeholder="Search all documents…" leading={<Search className="size-4" />} value={search} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
      </div>

      <StorageSummary className="mb-4" />

      {!searching && (folders.isLoading || children.length > 0) && (
        <ul className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="Folders">
          {folders.isLoading
            ? [0, 1, 2].map((i) => (
                <li key={i}>
                  <Skeleton className="h-[66px] w-full rounded-xl" />
                </li>
              ))
            : children.map((f) => (
                <li key={f.id}>
                  <FolderCard folder={f} manage={manage} onOpen={() => goTo(f.id)} onRename={() => setFolderDialog({ folder: f })} onDelete={() => setRemovingFolder(f)} />
                </li>
              ))}
        </ul>
      )}

      {uploads.length > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-dashed bg-subtle px-3 py-2 text-sm text-muted-foreground" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          Uploading {uploads.length === 1 ? uploads[0].name : plural(uploads.length, 'file')} to {here}…
        </div>
      )}

      <DataTable<DocumentDto>
        label="Documents"
        data={list.data}
        loading={list.isLoading || list.isFetching}
        error={list.error}
        onRetry={list.refetch}
        getRowId={(d) => d.id}
        onRowClick={(d) => drawer.open(d.id)}
        sort={params.sort}
        onSortChange={setSort}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyState={
          searching ? (
            <EmptyState icon={Search} title="No documents match" description="Try other words, or clear the search to browse folders." />
          ) : (
            <EmptyState
              icon={FolderOpen}
              compact={children.length > 0}
              title={emptyHere ? (current ? 'This folder is empty' : 'No documents yet') : `No documents directly in ${here}`}
              description={
                children.length > 0
                  ? 'Open a folder above, or upload files here.'
                  : manage
                    ? 'Upload files or drop them anywhere on this page. You can also add links to documents kept in Google Drive or Dropbox.'
                    : 'Nothing has been filed here yet.'
              }
              action={
                manage ? (
                  <Button onClick={() => picker.current?.click()}>
                    <Upload className="size-4" /> Upload
                  </Button>
                ) : undefined
              }
            />
          )
        }
        columns={[
          {
            id: 'name',
            header: 'Name',
            sortable: true,
            cell: (d) => {
              const Icon = documentIcon(d);
              const where = searching ? folderLabel(all, d.folderId) || 'Documents' : null;
              return (
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-medium">{d.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {where ? `${where} · ` : ''}
                      {d.kind === 'LINK' ? linkHost(d.url!) : d.fileName}
                    </div>
                  </div>
                </div>
              );
            },
          },
          { id: 'type', header: 'Type', hideOnMobile: true, cell: (d) => <span className="text-xs font-medium text-muted-foreground">{documentTypeLabel(d)}</span> },
          {
            id: 'related',
            header: 'Client / project',
            hideOnMobile: true,
            cell: (d) =>
              d.client || d.project ? (
                <div className="min-w-0 text-sm">
                  {d.client && <div className="truncate">{d.client.name}</div>}
                  {d.project && <div className="truncate text-xs text-muted-foreground">{d.project.code} · {d.project.name}</div>}
                </div>
              ) : (
                <span className="text-muted-foreground">—</span>
              ),
          },
          {
            id: 'updatedAt',
            header: 'Last changed',
            sortable: true,
            hideOnMobile: true,
            cell: (d) => (
              <div className="text-sm">
                <div>{formatDate(d.updatedAt)}</div>
                {d.updatedBy && <div className="text-xs text-muted-foreground">{d.updatedBy.name}</div>}
              </div>
            ),
          },
          {
            id: 'size',
            header: 'Size',
            sortable: true,
            align: 'right',
            hideOnMobile: true,
            cell: (d) => (d.size !== null ? <span className="tabular-nums">{formatBytes(d.size)}</span> : <span className="text-muted-foreground">—</span>),
          },
          {
            id: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (d) => (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${d.name}`} onClick={(e) => e.stopPropagation()}>
                    <Ellipsis className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                  {d.kind === 'LINK' ? (
                    <DropdownMenuItem onSelect={() => window.open(d.url!, '_blank', 'noopener,noreferrer')}>
                      <ExternalLink /> Open link
                    </DropdownMenuItem>
                  ) : (
                    <>
                      <DropdownMenuItem onSelect={() => void openDocumentFile(d.fileUrl!, d.fileName!, d.contentType)}>
                        <ExternalLink /> Open
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => downloadProtectedFile(d.fileUrl!, d.fileName!).catch((e) => toast.error("Couldn't download the file", { description: apiErrorMessage(e) }))}
                      >
                        <Download /> Download
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuItem onSelect={() => drawer.open(d.id)}>
                    <Pencil /> Details{manage ? ' and versions' : ''}
                  </DropdownMenuItem>
                  {manage && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => setRemovingDocument(d)}>
                        <Trash /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ),
          },
        ]}
      />
      {manage && (
        <p className="mt-3 text-xs text-muted-foreground">
          Drop files anywhere on this page, or paste them, to upload to {here}. PDFs, images, Word, Excel, PowerPoint, OpenDocument, text, CSV and ZIP files up to 10&nbsp;MB each.
          Files count toward your company&apos;s storage (see Subscription).
        </p>
      )}

      <div
        aria-hidden
        className={cn(
          'pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-[2px] transition-opacity',
          dragging ? 'opacity-100' : 'opacity-0',
        )}
      >
        <div className="rounded-2xl border-2 border-dashed border-primary bg-card px-10 py-8 text-center shadow-lg">
          <Upload className="mx-auto size-8 text-primary" />
          <p className="mt-3 font-display text-lg font-semibold">Drop to upload to {here}</p>
        </div>
      </div>

      <FolderDialog open={!!folderDialog} onOpenChange={(o) => !o && setFolderDialog(null)} folder={folderDialog?.folder} parentId={folderId} />
      <LinkDialog open={linkOpen} onOpenChange={setLinkOpen} folderId={folderId} onSaved={(d) => drawer.open(d.id)} />
      <ConfirmDialog
        open={!!removingFolder}
        onOpenChange={(o) => !o && setRemovingFolder(null)}
        destructive
        title={`Delete the folder “${removingFolder?.name}”?`}
        description="Only empty folders can be deleted."
        confirmLabel="Delete folder"
        onConfirm={() =>
          deleteFolder.mutateAsync(removingFolder!.id).then(
            () => toast.success('Folder deleted'),
            (e) => {
              toast.error("Couldn't delete the folder", { description: apiErrorMessage(e) });
              throw e;
            },
          )
        }
      />
      <ConfirmDialog
        open={!!removingDocument}
        onOpenChange={(o) => !o && setRemovingDocument(null)}
        destructive
        title={`Delete “${removingDocument?.name}”?`}
        description={removingDocument?.kind === 'LINK' ? 'Only the link is removed.' : 'The file and all its versions are deleted. This can’t be undone.'}
        confirmLabel="Delete"
        onConfirm={() =>
          deleteDocument.mutateAsync(removingDocument!.id).then(
            () => toast.success('Deleted'),
            (e) => {
              toast.error("Couldn't delete the document", { description: apiErrorMessage(e) });
              throw e;
            },
          )
        }
      />
      <DocumentDrawer />
    </>
  );
}

function FolderCard({ folder: f, manage, onOpen, onRename, onDelete }: { folder: DocumentFolderDto; manage: boolean; onOpen: () => void; onRename: () => void; onDelete: () => void }) {
  const counts = [f.folderCount && plural(f.folderCount, 'folder'), f.documentCount && plural(f.documentCount, 'document')].filter(Boolean).join(' · ') || 'Empty';
  return (
    <div className="group flex items-center gap-1 rounded-xl border bg-card p-1.5 pr-1 shadow-xs transition-colors hover:border-primary/40">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
          <Folder className="size-5" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{f.name}</span>
          <span className="block text-xs text-muted-foreground">{counts}</span>
        </span>
      </button>
      {manage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for folder ${f.name}`}>
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onRename}>
              <Pencil /> Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={onDelete} disabled={f.folderCount + f.documentCount > 0}>
              <Trash /> {f.folderCount + f.documentCount > 0 ? 'Delete (empty it first)' : 'Delete'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
