import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

export function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [matches, setMatches] = useState<boolean>(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function useLocalStorage<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v: T) => {
      setValue(v);
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* ignore */
      }
    },
    [key],
  );
  return [value, set];
}

export interface ListParams {
  page: number;
  pageSize: number;
  q?: string;
  sort?: string;
}

/**
 * List state (page/pageSize/q/sort + any extra filters) synced to the URL query string, so
 * lists are shareable and survive reloads. Changing anything but `page` resets to page 1.
 */
export function useListParams(defaults: Partial<ListParams> = {}) {
  const [sp, setSp] = useSearchParams();
  const params = useMemo<ListParams>(
    () => ({
      page: Math.max(1, Number(sp.get('page')) || defaults.page || 1),
      pageSize: Number(sp.get('pageSize')) || defaults.pageSize || 20,
      q: sp.get('q') || defaults.q || undefined,
      sort: sp.get('sort') || defaults.sort || undefined,
    }),
    [sp, defaults.page, defaults.pageSize, defaults.q, defaults.sort],
  );

  const update = useCallback(
    (patch: Record<string, string | number | undefined | null>) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === null || v === '') next.delete(k);
            else next.set(k, String(v));
          }
          if (!('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSp],
  );

  const filter = useCallback((key: string) => sp.get(key) ?? undefined, [sp]);

  return {
    params,
    filter,
    setPage: (page: number) => update({ page }),
    setPageSize: (pageSize: number) => update({ pageSize }),
    setSearch: (q: string) => update({ q }),
    setSort: (sort: string | undefined) => update({ sort }),
    setFilter: (key: string, value: string | undefined) => update({ [key]: value }),
    update,
  };
}
