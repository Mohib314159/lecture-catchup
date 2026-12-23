import type { Range } from '@core/search';
import type { SearchStatus } from '../../state/search';

/** Text with highlight ranges rendered as <mark>. Ranges must index into `text`. */
export function Marked({ text, ranges }: { text: string; ranges: Range[] }) {
  if (!ranges.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let at = 0;
  [...ranges]
    .sort((a, b) => a[0] - b[0])
    .forEach(([s, e], i) => {
      if (s < at || e > text.length) return;
      if (s > at) out.push(text.slice(at, s));
      out.push(
        <mark key={i} className="rounded-sm bg-accent/25 px-0.5 text-ink">
          {text.slice(s, e)}
        </mark>,
      );
      at = e;
    });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The summary shown above the search box: what is searchable and what is not. */
export function coverageText(s: SearchStatus): string {
  const parts = [s.pdfsPending ? `Reading your PDFs: ${s.pdfsIndexed} of ${s.pdfsIndexed + s.pdfsPending} done` : `${plural(s.pdfsIndexed, 'PDF')} indexed`];
  parts.push(s.pagesNoText ? `${plural(s.pagesNoText, 'page')} without text` : 'no pages without text');
  if (s.pdfsFailed) parts.push(`${plural(s.pdfsFailed, 'PDF')} unreadable`);
  if (s.pdfsUncached) parts.push(`${s.pdfsUncached} not cached`);
  parts.push(`${s.docs} items`);
  return parts.join(' · ');
}

export function CoverageLine({ status }: { status: SearchStatus }) {
  return (
    <div className="min-w-0 truncate text-xs text-ink-3" aria-live="polite">
      {coverageText(status)}
    </div>
  );
}
