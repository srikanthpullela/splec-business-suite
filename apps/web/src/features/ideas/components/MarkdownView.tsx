import { forwardRef, memo, useEffect, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ImageOff } from 'lucide-react';
import { ideaImageIdFromSrc } from '@splec/shared';
import { cn } from '@/lib/utils';
import { ideaImageObjectUrl } from '../images';

/**
 * An uploaded idea image, fetched with the user's token. Loading and error states contain no text
 * nodes on purpose: comments on the text are located by character offsets into the rendered text.
 */
function IdeaImage({ id, alt, title }: { id: string; alt: string; title?: string }) {
  const [state, setState] = useState<{ id: string; url?: string; failed?: boolean }>({ id });
  useEffect(() => {
    let alive = true;
    ideaImageObjectUrl(id).then(
      (url) => alive && setState({ id, url }),
      () => alive && setState({ id, failed: true }),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  if (state.id === id && state.failed) {
    return (
      <span role="img" aria-label={`${alt || 'Image'} (no longer available)`} title="This image is no longer available" className="idea-image-missing">
        <ImageOff aria-hidden className="size-5" />
      </span>
    );
  }
  if (state.id !== id || !state.url) return <span role="img" aria-label={alt || 'Image'} aria-busy className="idea-image-loading" />;
  return (
    <a href={state.url} target="_blank" rel="noreferrer" title={title ?? 'Open the full image'} className="idea-image-link">
      <img src={state.url} alt={alt} title={title} />
    </a>
  );
}

const components: Components = {
  img: ({ src, alt, title }) => {
    const id = ideaImageIdFromSrc(typeof src === 'string' ? src : null);
    if (id) return <IdeaImage id={id} alt={alt ?? ''} title={title} />;
    return <img src={typeof src === 'string' ? src : undefined} alt={alt ?? ''} title={title} loading="lazy" referrerPolicy="no-referrer" />;
  },
  a: ({ href, children, title }) => {
    const external = !!href && /^(https?:)?\/\//i.test(href);
    return (
      <a href={href} title={title} {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}>
        {children}
      </a>
    );
  },
};

const PLUGINS = [remarkGfm];

export interface MarkdownViewProps {
  source: string;
  className?: string;
  /** Smaller type for comments. */
  compact?: boolean;
}

/** Renders idea and comment markdown (GitHub-flavoured; raw HTML is ignored, links are sanitised). */
export const MarkdownView = memo(
  forwardRef<HTMLDivElement, MarkdownViewProps>(function MarkdownView({ source, className, compact }, ref) {
    return (
      <div ref={ref} className={cn('idea-prose', compact && 'idea-prose-compact', className)}>
        <ReactMarkdown remarkPlugins={PLUGINS} components={components} skipHtml>
          {source}
        </ReactMarkdown>
      </div>
    );
  }),
);
