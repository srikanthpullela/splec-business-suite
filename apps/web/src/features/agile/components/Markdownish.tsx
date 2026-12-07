import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const KEY_PREFIX = /^([A-Z][A-Z0-9]{1,9}-\d+):\s*/;

/** Renders inline `**bold**` and `` `code` `` spans as React nodes (never as HTML). */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    out.push(
      token.startsWith('**') ? (
        <strong key={i++} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>
      ) : (
        <code key={i++} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {token.slice(1, -1)}
        </code>
      ),
    );
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function ListItem({ text }: { text: string }) {
  const key = KEY_PREFIX.exec(text);
  return (
    <li className="pl-1">
      {key ? (
        <>
          <span className="font-mono text-xs text-muted-foreground">{key[1]}</span>{' '}
          {inline(text.slice(key[0].length))}
        </>
      ) : (
        inline(text)
      )}
    </li>
  );
}

/**
 * Safe renderer for the small markdown subset used in release notes: `#`/`##`/`###` headings,
 * `-`/`*` bullet lists, paragraphs, **bold** and `code`. Anything else is shown as plain text.
 */
export function Markdownish({ source, className }: { source: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (list.length) {
      const items = list;
      blocks.push(
        <ul key={blocks.length} className="list-disc space-y-1 pl-5 marker:text-muted-foreground/60">
          {items.map((t, i) => (
            <ListItem key={i} text={t} />
          ))}
        </ul>,
      );
      list = [];
    }
    if (para.length) {
      blocks.push(
        <p key={blocks.length} className="whitespace-pre-line">
          {inline(para.join('\n'))}
        </p>,
      );
      para = [];
    }
  };
  for (const raw of source.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1]!.length;
      blocks.push(
        <p
          key={blocks.length}
          role="heading"
          aria-level={level + 2}
          className={cn(
            'font-semibold text-foreground',
            level === 1 ? 'text-base' : 'text-sm',
            blocks.length > 0 && 'pt-2',
          )}
        >
          {inline(heading[2]!)}
        </p>,
      );
    } else if (bullet) {
      if (para.length) flush();
      list.push(bullet[1]!);
    } else if (!line.trim()) {
      flush();
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return (
    <div className={cn('space-y-2 text-sm leading-relaxed text-foreground/90', className)}>{blocks}</div>
  );
}
