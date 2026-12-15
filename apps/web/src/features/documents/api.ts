import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DOCUMENT_MAX_BYTES,
  type CreateDocumentFolderInput,
  type CreateDocumentLinkInput,
  type DocumentDetailDto,
  type DocumentDto,
  type DocumentFolderDto,
  type Paginated,
  type UpdateDocumentInput,
} from '@splec/shared';
import { api, ApiError } from '@/lib/api';
import { formatBytes } from '@/lib/files';
import { subscriptionKeys } from '@/features/admin/subscription/api';

type Params = Record<string, string | number | undefined>;

export const documentKeys = {
  all: ['documents'] as const,
  folders: ['documents', 'folders'] as const,
  lists: ['documents', 'list'] as const,
  list: (p: Params) => ['documents', 'list', p] as const,
  detail: (id: string) => ['documents', 'detail', id] as const,
};

export function useDocumentFolders() {
  return useQuery({ queryKey: documentKeys.folders, queryFn: ({ signal }) => api.get<DocumentFolderDto[]>('/document-folders', { signal }) });
}

export function useDocuments(params: Params) {
  return useQuery({
    queryKey: documentKeys.list(params),
    queryFn: ({ signal }) => api.get<Paginated<DocumentDto>>('/documents', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useDocument(id: string | null) {
  return useQuery({
    queryKey: documentKeys.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<DocumentDetailDto>(`/documents/${id}`, { signal }),
    enabled: !!id,
  });
}

/** Refreshes folders (counts) and lists; stores a fresh detail when given. */
export function useDocumentsChanged() {
  const qc = useQueryClient();
  return (detail?: DocumentDetailDto) => {
    if (detail) qc.setQueryData(documentKeys.detail(detail.id), detail);
    void qc.invalidateQueries({ queryKey: documentKeys.folders });
    void qc.invalidateQueries({ queryKey: documentKeys.lists });
    void qc.invalidateQueries({ queryKey: subscriptionKeys.storage });
    void qc.invalidateQueries({ queryKey: subscriptionKeys.current });
  };
}

export function useSaveFolder() {
  const changed = useDocumentsChanged();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: CreateDocumentFolderInput | { name: string } }) =>
      id ? api.patch<DocumentFolderDto>(`/document-folders/${id}`, { name: body.name }) : api.post<DocumentFolderDto>('/document-folders', body),
    onSuccess: () => changed(),
  });
}

export function useDeleteFolder() {
  const changed = useDocumentsChanged();
  return useMutation({ mutationFn: (id: string) => api.delete(`/document-folders/${id}`), onSuccess: () => changed() });
}

export function useAddLink() {
  const changed = useDocumentsChanged();
  return useMutation({ mutationFn: (body: CreateDocumentLinkInput) => api.post<DocumentDetailDto>('/documents/links', body), onSuccess: changed });
}

export function useUpdateDocument() {
  const changed = useDocumentsChanged();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: UpdateDocumentInput }) => api.patch<DocumentDetailDto>(`/documents/${id}`, body), onSuccess: changed });
}

export function useDeleteDocument() {
  const qc = useQueryClient();
  const changed = useDocumentsChanged();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: documentKeys.detail(id) });
      changed();
    },
  });
}

export function useDeleteVersion(id: string) {
  const changed = useDocumentsChanged();
  return useMutation({ mutationFn: (number: number) => api.delete<DocumentDetailDto>(`/documents/${id}/versions/${number}`), onSuccess: changed });
}

function checkSize(file: File) {
  if (file.size > DOCUMENT_MAX_BYTES) throw new ApiError(413, `“${file.name}” is ${formatBytes(file.size)}; files can be up to ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB.`);
}

/** Uploads a file as a new document in a folder (or at the top level). */
export function uploadDocument(file: File, place: { folderId?: string | null }) {
  checkSize(file);
  const form = new FormData();
  form.append('file', file, file.name || 'document');
  return api.post<DocumentDetailDto>('/documents', form, place.folderId ? { query: { folderId: place.folderId } } : undefined);
}

/** Uploads a newer version of a file document. */
export function uploadVersion(id: string, file: File, note?: string) {
  checkSize(file);
  const form = new FormData();
  form.append('file', file, file.name || 'document');
  return api.post<DocumentDetailDto>(`/documents/${id}/versions`, form, note ? { query: { note } } : undefined);
}
