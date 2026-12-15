import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssetDetailDto,
  AssetDto,
  AssetSummaryDto,
  AssignAssetInput,
  AttachmentDto,
  CreateAssetInput,
  Paginated,
  ReturnAssetInput,
  UpdateAssetInput,
} from '@splec/shared';
import { api } from '@/lib/api';

type Params = Record<string, string | number | undefined>;

export const assetKeys = {
  all: ['assets'] as const,
  lists: ['assets', 'list'] as const,
  list: (p: Params) => ['assets', 'list', p] as const,
  summary: ['assets', 'summary'] as const,
  detail: (id: string) => ['assets', 'detail', id] as const,
};

export function useAssets(params: Params) {
  return useQuery({
    queryKey: assetKeys.list(params),
    queryFn: ({ signal }) => api.get<Paginated<AssetDto>>('/assets', { query: params, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useAssetSummary() {
  return useQuery({ queryKey: assetKeys.summary, queryFn: ({ signal }) => api.get<AssetSummaryDto>('/assets/summary', { signal }) });
}

export function useAsset(id: string | null) {
  return useQuery({
    queryKey: assetKeys.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<AssetDetailDto>(`/assets/${id}`, { signal }),
    enabled: !!id,
  });
}

/** Stores the fresh detail and refreshes lists and totals. */
function useAssetSaved() {
  const qc = useQueryClient();
  return (detail: AssetDetailDto) => {
    qc.setQueryData(assetKeys.detail(detail.id), detail);
    void qc.invalidateQueries({ queryKey: assetKeys.lists });
    void qc.invalidateQueries({ queryKey: assetKeys.summary });
  };
}

export function useSaveAsset() {
  const saved = useAssetSaved();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: CreateAssetInput | UpdateAssetInput }) =>
      id ? api.patch<AssetDetailDto>(`/assets/${id}`, body) : api.post<AssetDetailDto>('/assets', body),
    onSuccess: saved,
  });
}

export function useAssignAsset(id: string) {
  const saved = useAssetSaved();
  return useMutation({ mutationFn: (body: AssignAssetInput) => api.post<AssetDetailDto>(`/assets/${id}/assign`, body), onSuccess: saved });
}

export function useReturnAsset(id: string) {
  const saved = useAssetSaved();
  return useMutation({ mutationFn: (body: Partial<ReturnAssetInput>) => api.post<AssetDetailDto>(`/assets/${id}/return`, body), onSuccess: saved });
}

export function useDeleteAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/assets/${id}`),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: assetKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: assetKeys.lists });
      void qc.invalidateQueries({ queryKey: assetKeys.summary });
    },
  });
}

/** Keeps the open asset (and the paperclip counts in the list) in step as files are added or removed. */
export function useAssetFiles(id: string) {
  const qc = useQueryClient();
  const update = (fn: (files: AttachmentDto[]) => AttachmentDto[]) => {
    qc.setQueryData<AssetDetailDto>(assetKeys.detail(id), (a) => {
      if (!a) return a;
      const attachments = fn(a.attachments);
      return { ...a, attachments, fileCount: attachments.length };
    });
    void qc.invalidateQueries({ queryKey: assetKeys.lists });
  };
  return {
    added: (file: AttachmentDto) => update((files) => [...files, file]),
    removed: (fileId: string) => update((files) => files.filter((f) => f.id !== fileId)),
  };
}
