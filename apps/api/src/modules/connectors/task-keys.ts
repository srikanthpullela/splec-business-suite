/** Task keys such as `WEB-12`: project code (2–10 chars, starts with a letter) + task number. */
const TASK_KEY_REGEX = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,9})\b/g;
const MAX_SCAN_LENGTH = 20_000;

export interface TaskKeyRef {
  code: string;
  number: number;
  key: string;
}

/**
 * Finds distinct task keys in free text (commit messages, PR titles/bodies, branch names).
 * Keys are case-sensitive by default so prose like "utf-8" is ignored; branch names are usually
 * lowercase, so pass `caseInsensitive` for those.
 */
export function extractTaskKeys(text: string | null | undefined, opts: { caseInsensitive?: boolean; max?: number } = {}): TaskKeyRef[] {
  if (!text) return [];
  const source = (opts.caseInsensitive ? text.toUpperCase() : text).slice(0, MAX_SCAN_LENGTH);
  const max = opts.max ?? 50;
  const found = new Map<string, TaskKeyRef>();
  for (const m of source.matchAll(TASK_KEY_REGEX)) {
    const number = Number(m[2]);
    if (number < 1) continue;
    const key = `${m[1]}-${number}`;
    if (!found.has(key)) found.set(key, { code: m[1]!, number, key });
    if (found.size >= max) break;
  }
  return [...found.values()];
}

/** Union of keys from several texts (deduplicated, order preserved). */
export function mergeTaskKeys(...lists: TaskKeyRef[][]): TaskKeyRef[] {
  const out = new Map<string, TaskKeyRef>();
  for (const list of lists) for (const k of list) if (!out.has(k.key)) out.set(k.key, k);
  return [...out.values()];
}
