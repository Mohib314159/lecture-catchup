import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  CircleHelp,
  FileText,
  Library as LibraryIcon,
  ListChecks,
  NotebookPen,
  Play,
  Search,
  type LucideIcon,
} from 'lucide-react';
import type { SearchHit, SearchType } from '@core/search';
import { STORE_EDITION } from '@core';
import { useAppState } from '../../state/store';
import { openSearchTarget, useSearch } from '../../state/search';
import { useRouteQuery } from '../../router';
import { EmptyState, ModuleDot } from '../../components/ui';
import { CoverageLine, Marked } from './parts';
import { AnswerCard, isQuestion } from './AnswerCard';
import { openTranscriptRow, TranscriptResults, useTranscriptResults } from './TranscriptResults';
import { useSaveTranscripts } from '../../state/transcripts';
import { navigate } from '../../router';
import { useViewState } from '../../state/viewState';

export const TYPE_META: Record<SearchType, { label: string; plural: string; icon: LucideIcon; action: string }> = {
  lecture: { label: 'Lecture', plural: 'Lectures', icon: Play, action: 'Open recording' },
  sheet: { label: 'Sheet', plural: 'Sheets', icon: FileText, action: 'Open sheet' },
  question: { label: 'Question', plural: 'Questions', icon: ListChecks, action: 'Open question' },
  note: { label: 'Note', plural: 'Notes', icon: NotebookPen, action: 'Open notes' },
  bookmark: { label: 'Bookmark', plural: 'Bookmarks', icon: BookmarkIcon, action: 'Jump to time' },
  confusion: { label: 'Confusion', plural: 'Confusions', icon: CircleHelp, action: 'Open notes' },
  resource: { label: 'Resource', plural: 'Library', icon: LibraryIcon, action: 'Open in library' },
  page: { label: 'PDF page', plural: 'PDF pages', icon: FileText, action: 'Open page' },
};

const GROUPS: { id: string; label: string; types: SearchType[] }[] = [
  { id: 'lectures', label: 'Lectures', types: ['lecture'] },
  { id: 'sheets', label: 'Sheets and questions', types: ['sheet', 'question'] },
  { id: 'mine', label: 'Your notes', types: ['note', 'bookmark', 'confusion'] },
  { id: 'library', label: 'Library and PDF pages', types: ['resource', 'page'] },
];

const CHIPS: { id: string; label: string; types: SearchType[] }[] = [
  { id: 'all', label: 'All', types: [] },
  { id: 'lecture', label: 'Lectures', types: ['lecture'] },
  { id: 'sheets', label: 'Sheets', types: ['sheet', 'question'] },
  { id: 'notes', label: 'Notes', types: ['note', 'bookmark', 'confusion'] },
  { id: 'pdf', label: 'PDFs', types: ['resource', 'page'] },
  ...(STORE_EDITION ? [] : [{ id: 'transcript', label: 'Transcripts', types: [] }]),
];

const PER_GROUP = 6;

export default function SearchView() {
  const params = useRouteQuery();
  const urlQ = params.get('q') ?? '';
  const [input, setInput] = useState(urlQ);
  const lastPushed = useRef(urlQ);
  const [chip, setChip] = useViewState('search.chip', 'all');
  const [moduleId, setModuleId] = useViewState('search.module', '');
  const [expanded, setExpanded] = useViewState<Record<string, boolean>>('search.expanded', {});
  const [sel, setSel] = useState(0);
  const allModules = useAppState((s) => s.modules);
  const modules = useMemo(() => allModules.filter((m) => !m.archived), [allModules]);
  const inputRef = useRef<HTMLInputElement>(null);

  // The palette (or a link) can change ?q= while this view is open.
  useEffect(() => {
    if (urlQ !== lastPushed.current) {
      lastPushed.current = urlQ;
      setInput(urlQ);
    }
  }, [urlQ]);

  useEffect(() => inputRef.current?.focus(), []);

  const onInput = (v: string) => {
    setInput(v);
    lastPushed.current = v;
    const hash = v ? `#/search?q=${encodeURIComponent(v)}` : '#/search';
    if (location.hash !== hash) history.replaceState(history.state, '', hash);
  };

  const filters = useMemo(
    () => ({ moduleId: moduleId || undefined, types: CHIPS.find((c) => c.id === chip)?.types, limit: 120 }),
    [moduleId, chip],
  );
  const { results, status, searching } = useSearch(input, filters);

  const onlyTranscripts = chip === 'transcript';
  // Nothing under the chosen filter: see whether it is found elsewhere.
  const elsewhere = useSearch(results.length === 0 && !searching && chip !== 'all' && !onlyTranscripts ? input : '', useMemo(() => ({ moduleId: moduleId || undefined, limit: 100 }), [moduleId])).results.length;
  const transcripts = useTranscriptResults(input, moduleId, chip === 'all' || onlyTranscripts);
  const saving = useSaveTranscripts();

  const groups = useMemo(() => {
    if (onlyTranscripts) return [];
    const out = GROUPS.map((g) => ({ ...g, hits: results.filter((h) => g.types.includes(h.doc.type)) })).filter((g) => g.hits.length);
    out.sort((a, b) => Number(!!a.hits[0].partial) - Number(!!b.hits[0].partial) || b.hits[0].score - a.hits[0].score);
    return out;
  }, [results, onlyTranscripts]);

  const visible = useMemo(() => groups.flatMap((g) => (expanded[g.id] ? g.hits : g.hits.slice(0, PER_GROUP))), [groups, expanded]);

  useEffect(() => setSel(0), [input, chip, moduleId]);
  useEffect(() => {
    document.querySelector(`[data-hit="${sel}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [sel]);

  const query = input.trim();
  const yet = status.pdfsPending > 0 ? ' yet' : '';
  const best = groups[0]?.hits[0];
  const note =
    !best || transcripts.groups.some((g) => !g.hits[0]?.partial)
      ? ''
      : best.close
        ? `No exact match for “${query}”${yet}. Showing close spellings.`
        : best.partial
          ? `Nothing has all of these words${yet}. These come closest.`
          : '';
  const colorOf = (id?: string) => allModules.find((m) => m.id === id)?.color;
  let idx = -1;

  return (
    <div className="mx-auto flex h-full w-full max-w-[1100px] flex-col px-6 py-6">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h1 className="heading">Search</h1>
        <CoverageLine status={status} />
      </div>

      <div className="card flex h-12 shrink-0 items-center gap-2.5 px-4">
        <Search size={16} strokeWidth={1.75} className="shrink-0 text-ink-3" />
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.max(0, Math.min(visible.length + transcripts.rows.length - 1, s + 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter' && visible[sel]) {
              e.preventDefault();
              openSearchTarget(visible[sel].doc.target);
            } else if (e.key === 'Enter' && transcripts.rows[sel - visible.length]) {
              e.preventDefault();
              openTranscriptRow(transcripts.rows[sel - visible.length]);
            }
          }}
          placeholder={'Search lectures, notes, sheets and PDFs. Use "quotes" for an exact phrase'}
          aria-label="Search everything"
          spellCheck={false}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-4 focus:outline-none"
        />
        {searching && <span className="text-2xs text-ink-3">searching</span>}
      </div>

      <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2">
        {CHIPS.map((c) => (
          <button key={c.id} type="button" onClick={() => setChip(c.id)} className={`chip ${chip === c.id ? 'chip-on' : ''}`}>
            {c.label}
          </button>
        ))}
        <select
          value={moduleId}
          onChange={(e) => setModuleId(e.target.value)}
          aria-label="Module"
          className="input ml-auto w-48 min-w-0"
        >
          <option value="">All modules</option>
          {modules.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
        {!query ? (
          <EmptyState
            icon={<Search size={22} strokeWidth={1.5} />}
            title="Search everything you have studied"
            body={`Lecture titles, your notes, bookmarks, problem sheets, questions, the text of cached PDFs${saving ? ' and saved transcripts' : ''}, all on this device.`}
          />
        ) : onlyTranscripts && transcripts.saved === 0 ? (
          <EmptyState
            title="No transcripts saved yet"
            body={saving ? 'Open a lecture, or choose Fetch transcript in its menu. Not every recording has one.' : 'Turn on saving lecture transcripts to search what was said.'}
            action={
              saving ? undefined : (
                <button type="button" className="btn" onClick={() => navigate('settings')}>
                  Open Settings
                </button>
              )
            }
          />
        ) : (onlyTranscripts || (results.length === 0 && !searching)) && transcripts.groups.length === 0 ? (
          <EmptyState
            title={`Nothing found for “${query}”`}
            body={
              elsewhere > 0
                ? `Nothing in ${CHIPS.find((c) => c.id === chip)?.label}, but it is in your other material.`
                : !onlyTranscripts && status.pdfsPending > 0
                  ? `Still reading ${status.pdfsPending} of your PDFs. Anything found in them appears here by itself.`
                  : !onlyTranscripts && (status.pagesNoText > 0 || status.pdfsUncached > 0)
                    ? 'Scanned pages and PDFs that are not saved on this device cannot be searched by content.'
                    : 'Try fewer words, or check the spelling.'
            }
            action={
              elsewhere > 0 ? (
                <button type="button" className="btn" onClick={() => setChip('all')}>
                  Search everything
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
          {isQuestion(query) && <AnswerCard question={query} moduleId={moduleId || undefined} />}
          {note && <p className="mb-3 px-1 text-sm text-ink-3">{note}</p>}
          {groups.map((g) => {
            const shown = expanded[g.id] ? g.hits : g.hits.slice(0, PER_GROUP);
            return (
              <section key={g.id} className="mb-4">
                <div className="label mb-1.5 flex items-center gap-2 px-1">
                  {g.label}
                  <span className="num text-ink-4">{g.hits.length}</span>
                </div>
                <div className="card divide-y divide-line overflow-hidden">
                  {shown.map((h) => {
                    idx++;
                    return <Row key={h.doc.id} hit={h} i={idx} active={idx === sel} color={colorOf(h.doc.moduleId)} onHover={setSel} />;
                  })}
                </div>
                {g.hits.length > PER_GROUP && (
                  <button type="button" className="btn-ghost mt-1" onClick={() => setExpanded((e) => ({ ...e, [g.id]: !e[g.id] }))}>
                    {expanded[g.id] ? 'Show fewer' : `Show ${g.hits.length - PER_GROUP} more`}
                  </button>
                )}
              </section>
            );
          })}
          <TranscriptResults model={transcripts} sel={sel} base={visible.length} onHover={setSel} />
          </>
        )}
      </div>

    </div>
  );
}

function Row({ hit, i, active, color, onHover }: { hit: SearchHit; i: number; active: boolean; color?: string; onHover: (i: number) => void }) {
  const d = hit.doc;
  const meta = TYPE_META[d.type];
  const Icon = meta.icon;
  const title = d.title || d.label || meta.label;
  return (
    <button
      type="button"
      data-hit={i}
      onMouseMove={() => !active && onHover(i)}
      onClick={() => openSearchTarget(d.target)}
      className={`flex w-full min-w-0 items-start gap-3 px-3.5 py-2.5 text-left ${active ? 'bg-raised' : ''}`}
    >
      <Icon size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-ink-3" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">
          {d.title ? <Marked text={d.title} ranges={hit.titleRanges} /> : title}
        </span>
        {hit.snippet && !['lecture', 'sheet', 'resource'].includes(d.type) && (
          <span className="mt-0.5 line-clamp-2 block break-words text-xs leading-relaxed text-ink-2">
            <Marked text={hit.snippet.text} ranges={hit.snippet.ranges} />
          </span>
        )}
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-2xs text-ink-3">
          {color && <ModuleDot color={color} />}
          <span className="truncate">{d.source}</span>
        </span>
      </span>
      <span className="mt-0.5 hidden shrink-0 text-2xs text-ink-3 sm:inline">{active ? `${meta.action} ↵` : meta.label}</span>
    </button>
  );
}
