import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Code, Heading2, ImagePlus, Italic, Link as LinkIcon, List, ListChecks, ListOrdered, LoaderCircle, Quote } from 'lucide-react';
import { toast } from 'sonner';
import { IDEA_IMAGE_TYPES } from '@splec/shared';
import { Kbd, modKey } from '@/components/ui/kbd';
import { Tooltip } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { isSupportedImage, uploadIdeaImage } from '../images';
import { codeSelection, imageMarkdown, insertLink, insertText, prefixLines, wrapSelection, type TextEdit } from '../markdown-edit';
import { MarkdownView } from './MarkdownView';

type Edit = (value: string, start: number, end: number) => TextEdit;

interface Tool {
  label: string;
  icon: ReactNode;
  run: Edit;
  /** Shown in comment boxes too. */
  compact?: boolean;
}

const TOOLS: Tool[] = [
  { label: 'Heading', icon: <Heading2 />, run: (v, s, e) => prefixLines(v, s, e, '## ') },
  { label: `Bold (${modKey}+B)`, icon: <span className="text-[13px] font-bold leading-none">B</span>, run: (v, s, e) => wrapSelection(v, s, e, '**', '**', 'bold text'), compact: true },
  { label: `Italic (${modKey}+I)`, icon: <Italic />, run: (v, s, e) => wrapSelection(v, s, e, '_', '_', 'italic text'), compact: true },
  { label: 'Bulleted list', icon: <List />, run: (v, s, e) => prefixLines(v, s, e, '- '), compact: true },
  { label: 'Numbered list', icon: <ListOrdered />, run: (v, s, e) => prefixLines(v, s, e, (i) => `${i + 1}. `) },
  { label: 'Checklist', icon: <ListChecks />, run: (v, s, e) => prefixLines(v, s, e, '- [ ] ') },
  { label: 'Quote', icon: <Quote />, run: (v, s, e) => prefixLines(v, s, e, '> ') },
  { label: 'Code', icon: <Code />, run: codeSelection, compact: true },
  { label: `Link (${modKey}+K)`, icon: <LinkIcon />, run: insertLink, compact: true },
];

export interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Comment box: shorter, fewer tools. */
  compact?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Ctrl/⌘ + Enter. */
  onSubmit?: () => void;
  /** Busy while images upload — don't save until it is false again. */
  onUploadingChange?: (uploading: boolean) => void;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

/** Markdown textarea with a formatting toolbar, preview, and image upload (button, paste or drop). */
export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  compact,
  autoFocus,
  disabled,
  onSubmit,
  onUploadingChange,
  className,
  ...textareaProps
}: MarkdownEditorProps) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  latest.current = value;
  const nextSelection = useRef<[number, number] | null>(null);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [uploading, setUploading] = useState(0);

  useLayoutEffect(() => {
    const el = textarea.current;
    const sel = nextSelection.current;
    if (!el || !sel) return;
    nextSelection.current = null;
    el.focus();
    el.setSelectionRange(sel[0], sel[1]);
  }, [value]);

  useEffect(() => onUploadingChange?.(uploading > 0), [uploading, onUploadingChange]);

  const apply = (edit: Edit) => {
    const el = textarea.current;
    if (!el) return;
    const r = edit(latest.current, el.selectionStart, el.selectionEnd);
    nextSelection.current = [r.selectionStart, r.selectionEnd];
    onChange(r.value);
  };

  const upload = async (files: File[]) => {
    const images = files.filter(isSupportedImage);
    if (!images.length) {
      if (files.length) toast.error('Only PNG, JPEG, WebP and GIF images can be added');
      return;
    }
    setTab('write');
    for (const file of images) {
      const token = `![Uploading ${file.name.replace(/[[\]\n]/g, '') || 'image'}…](#uploading-${Math.random().toString(36).slice(2, 10)})`;
      apply((v, s, e) => insertText(v, s, e, `${s > 0 && v[s - 1] !== '\n' ? '\n' : ''}${token}\n`));
      setUploading((n) => n + 1);
      try {
        const image = await uploadIdeaImage(file);
        const markdown = imageMarkdown(file.name, image.url);
        const current = latest.current;
        onChange(current.includes(token) ? current.replace(token, markdown) : `${current}\n${markdown}\n`);
      } catch (err) {
        onChange(latest.current.replace(`${token}\n`, '').replace(token, ''));
        toast.error(`Couldn't add ${file.name || 'the image'}`, { description: apiErrorMessage(err) });
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files];
    if (files.some(isSupportedImage)) {
      e.preventDefault();
      void upload(files);
    }
  };

  const onDrop = (e: DragEvent<HTMLTextAreaElement>) => {
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    e.preventDefault();
    void upload(files);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'enter' && onSubmit) {
      e.preventDefault();
      onSubmit();
    } else if (!e.shiftKey && (key === 'b' || key === 'i' || key === 'k')) {
      e.preventDefault();
      e.stopPropagation(); // ⌘K also opens the command palette
      apply(key === 'b' ? TOOLS[1]!.run : key === 'i' ? TOOLS[2]!.run : insertLink);
    }
  };

  const tools = compact ? TOOLS.filter((t) => t.compact) : TOOLS;
  const toolButton = 'flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50 [&_svg]:size-4';

  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg border border-input bg-background shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25',
        disabled && 'opacity-60',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-1 border-b bg-subtle px-1.5 py-1">
        <div role="tablist" aria-label="Editor mode" className="flex gap-0.5">
          {(['write', 'preview'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                tab === t ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t === 'write' ? 'Write' : 'Preview'}
            </button>
          ))}
        </div>
        {tab === 'write' && (
          <div className="flex flex-wrap items-center gap-0.5" role="toolbar" aria-label="Formatting">
            {tools.map((t) => (
              <Tooltip key={t.label} content={t.label}>
                <button type="button" className={toolButton} aria-label={t.label} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => apply(t.run)}>
                  {t.icon}
                </button>
              </Tooltip>
            ))}
            <Tooltip content="Add images (or paste / drop them)">
              <button type="button" className={toolButton} aria-label="Add images" disabled={disabled} onClick={() => fileInput.current?.click()}>
                <ImagePlus />
              </button>
            </Tooltip>
          </div>
        )}
      </div>

      {tab === 'write' ? (
        <textarea
          ref={textarea}
          {...textareaProps}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={onPaste}
          onDrop={onDrop}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          autoFocus={autoFocus}
          disabled={disabled}
          rows={compact ? 3 : 18}
          className={cn(
            'block w-full resize-y bg-transparent px-3 py-2.5 text-sm leading-relaxed outline-none placeholder:text-muted-foreground field-sizing-content',
            compact ? 'min-h-20 max-h-80' : 'min-h-80 max-h-[70vh]',
          )}
        />
      ) : (
        <div className={cn('overflow-y-auto px-3 py-2.5', compact ? 'min-h-20 max-h-80' : 'min-h-80 max-h-[70vh]')}>
          {value.trim() ? <MarkdownView source={value} compact={compact} /> : <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-subtle px-3 py-1.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          {uploading > 0 ? (
            <>
              <LoaderCircle className="size-3.5 animate-spin" /> Uploading {uploading === 1 ? 'an image' : `${uploading} images`}…
            </>
          ) : compact ? (
            'Markdown · paste images'
          ) : (
            'Markdown supported · paste or drop images'
          )}
        </span>
        {onSubmit && (
          <span>
            <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd> to {compact ? 'send' : 'save'}
          </span>
        )}
      </div>
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept={IDEA_IMAGE_TYPES.join(',')}
        onChange={(e) => {
          void upload([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
