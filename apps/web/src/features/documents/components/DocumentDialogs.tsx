import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import {
  createDocumentLinkSchema,
  renameDocumentFolderSchema,
  updateDocumentSchema,
  type CreateDocumentLinkForm,
  type CreateDocumentLinkInput,
  type DocumentDetailDto,
  type DocumentFolderDto,
  type RenameDocumentFolderInput,
  type UpdateDocumentForm,
  type UpdateDocumentInput,
} from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useClientOptions, useProjectOptions } from '@/features/projects/api';
import { useAddLink, useDocumentFolders, useSaveFolder, useUpdateDocument } from '../api';
import { folderLabel, folderOptions } from '../meta';

/** New folder (inside `parentId`) or rename `folder`. */
export function FolderDialog({ open, onOpenChange, folder, parentId }: { open: boolean; onOpenChange: (o: boolean) => void; folder?: DocumentFolderDto | null; parentId?: string | null }) {
  const save = useSaveFolder();
  const folders = useDocumentFolders();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RenameDocumentFolderInput>({ resolver: zodResolver(renameDocumentFolderSchema), defaultValues: { name: '' } });
  useEffect(() => {
    if (open) reset({ name: folder?.name ?? '' });
  }, [open, folder, reset]);
  const where = folderLabel(folders.data ?? [], folder ? folder.parentId : parentId);

  const onSubmit = handleSubmit(async ({ name }) => {
    try {
      await save.mutateAsync({ id: folder?.id, body: { name, parentId: parentId ?? null } });
      toast.success(folder ? 'Folder renamed' : `Folder “${name}” created`);
      onOpenChange(false);
    } catch (e) {
      if (!applyApiErrors(e, setError)) setError('name', { message: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{folder ? 'Rename folder' : 'New folder'}</DialogTitle>
          <DialogDescription>{where ? `In ${where}` : 'At the top level of Documents'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="Name" required error={errors.name?.message}>
            <Input {...register('name')} placeholder="e.g. Contracts" autoFocus />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {folder ? 'Rename' : 'Create folder'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function useLinkTargets(open: boolean) {
  const clients = useClientOptions();
  const projects = useProjectOptions(open);
  return {
    clientOptions: clients.options.map((c) => ({ value: c.id, label: c.name })),
    projectOptions: (projects.data ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` })),
    clientsUnavailable: clients.unavailable,
  };
}

/** Adds a link to a document kept elsewhere (Google Drive, Dropbox, Notion…). */
export function LinkDialog({ open, onOpenChange, folderId, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; folderId: string | null; onSaved?: (d: DocumentDetailDto) => void }) {
  const add = useAddLink();
  const folders = useDocumentFolders();
  const targets = useLinkTargets(open);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateDocumentLinkForm, unknown, CreateDocumentLinkInput>({ resolver: zodResolver(createDocumentLinkSchema) });
  useEffect(() => {
    if (open) reset({ name: '', url: '', description: '', folderId: folderId ?? '', clientId: '', projectId: '' });
  }, [open, folderId, reset]);
  const where = folderLabel(folders.data ?? [], folderId);

  const onSubmit = handleSubmit(async (v) => {
    try {
      const saved = await add.mutateAsync(v);
      toast.success('Link added', { description: saved.name });
      onOpenChange(false);
      onSaved?.(saved);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error("Couldn't add the link", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a link</DialogTitle>
          <DialogDescription>A document kept elsewhere, e.g. in Google Drive or Dropbox{where ? `, filed in ${where}` : ''}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="Web address" required error={errors.url?.message}>
            <Input {...register('url')} type="url" inputMode="url" placeholder="https://drive.google.com/…" autoFocus />
          </FormField>
          <FormField label="Name" required error={errors.name?.message}>
            <Input {...register('name')} placeholder="e.g. Brand guidelines" />
          </FormField>
          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={2} {...register('description')} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Client" error={errors.clientId?.message}>
              <Select {...register('clientId')} placeholder={targets.clientsUnavailable ? 'Clients unavailable' : 'None'} disabled={targets.clientsUnavailable} options={targets.clientOptions} />
            </FormField>
            <FormField label="Project" error={errors.projectId?.message}>
              <Select {...register('projectId')} placeholder="None" options={targets.projectOptions} />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Add link
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Rename, describe, move or tag a document (and change a link's address). */
export function EditDocumentDialog({ open, onOpenChange, document }: { open: boolean; onOpenChange: (o: boolean) => void; document: DocumentDetailDto }) {
  const update = useUpdateDocument();
  const folders = useDocumentFolders();
  const targets = useLinkTargets(open);
  const link = document.kind === 'LINK';
  // Keep the current client and project selectable even when they aren't in the first page of options.
  const withCurrent = (options: { value: string; label: string }[], current: { value: string; label: string } | null) =>
    current && !options.some((o) => o.value === current.value) ? [...options, current] : options;
  const clientOptions = withCurrent(targets.clientOptions, document.client && { value: document.client.id, label: document.client.name });
  const projectOptions = withCurrent(targets.projectOptions, document.project && { value: document.project.id, label: `${document.project.code} · ${document.project.name}` });
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<UpdateDocumentForm, unknown, UpdateDocumentInput>({ resolver: zodResolver(updateDocumentSchema) });
  useEffect(() => {
    if (!open) return;
    reset({
      name: document.name,
      description: document.description ?? '',
      folderId: document.folderId ?? '',
      clientId: document.client?.id ?? '',
      projectId: document.project?.id ?? '',
      ...(link && { url: document.url ?? '' }),
    });
  }, [open, document, link, reset]);

  const onSubmit = handleSubmit(async (v) => {
    try {
      const { clientId, ...rest } = v;
      // Without access to clients the field is read-only, so leave the link as it is.
      const body = { ...rest, folderId: v.folderId ?? null, projectId: v.projectId ?? null, ...(!targets.clientsUnavailable && { clientId: clientId ?? null }) };
      await update.mutateAsync({ id: document.id, body });
      toast.success('Document updated');
      onOpenChange(false);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error("Couldn't save the changes", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {link ? 'link' : 'document'}</DialogTitle>
          <DialogDescription>{link ? document.url : document.fileName}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="Name" required error={errors.name?.message}>
            <Input {...register('name')} />
          </FormField>
          {link && (
            <FormField label="Web address" required error={errors.url?.message}>
              <Input {...register('url')} type="url" inputMode="url" />
            </FormField>
          )}
          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={2} {...register('description')} />
          </FormField>
          <FormField label="Folder" error={errors.folderId?.message}>
            <Select {...register('folderId')} placeholder="Top level (no folder)" options={folderOptions(folders.data ?? [])} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Client" error={errors.clientId?.message}>
              <Select {...register('clientId')} placeholder={targets.clientsUnavailable ? 'Clients unavailable' : 'None'} disabled={targets.clientsUnavailable} options={clientOptions} />
            </FormField>
            <FormField label="Project" error={errors.projectId?.message}>
              <Select {...register('projectId')} placeholder="None" options={projectOptions} />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
