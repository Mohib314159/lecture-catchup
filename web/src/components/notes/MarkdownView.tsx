import { useMemo } from 'react';
import 'katex/dist/katex.min.css';
import './markdown.css';
import { renderMarkdown } from './markdown';

export function MarkdownView({ source, className = '', empty }: { source: string; className?: string; empty?: string }) {
  const html = useMemo(() => renderMarkdown(source), [source]);
  if (!source.trim()) return empty ? <div className={`text-sm text-ink-4 ${className}`}>{empty}</div> : null;
  // html is sanitized by DOMPurify in renderMarkdown
  return <div className={`lc-md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
