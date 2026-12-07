import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type SearchResultType = 'client' | 'lead' | 'project' | 'task' | 'employee' | 'invoice';

export interface SearchResult {
  type: SearchResultType;
  id: string;
  title: string;
  subtitle?: string;
  url: string;
}

export function useGlobalSearch(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: ['search', term],
    queryFn: ({ signal }) => api.get<{ results: SearchResult[] }>('/search', { query: { q: term }, signal }),
    enabled: term.length >= 2,
    retry: false,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });
}
