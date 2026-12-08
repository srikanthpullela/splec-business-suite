const MAX_LEN = 10;

/**
 * Suggests a project code from its name: initials of the words ("Website Revamp" → "WR"),
 * or the first letters of a single word ("Elqyra" → "ELQ"). Always 2–10 chars, starts with a letter.
 */
export function suggestProjectCode(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toUpperCase());
  let code = '';
  if (words.length >= 2) code = words.slice(0, 4).map((w) => w[0]).join('');
  if (code.length < 2) code = (words[0] ?? '').slice(0, 3);
  if (!/^[A-Z]/.test(code)) code = `P${code}`;
  if (code.length < 2) code = `${code}PR`.slice(0, 3);
  return code.slice(0, MAX_LEN);
}

/** Returns `base` or `base2`, `base3`… (truncated to fit 10 chars) — the first not in `taken`. */
export function dedupeProjectCode(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((c) => c.toUpperCase()));
  if (!used.has(base)) return base;
  for (let n = 2; n < 100_000; n++) {
    const suffix = String(n);
    const candidate = `${base.slice(0, MAX_LEN - suffix.length)}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('Unable to generate a unique project code');
}
