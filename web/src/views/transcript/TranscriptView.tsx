/**
 * One lecture's saved transcript to read, search, copy and download (#/transcript/<lectureId>).
 * Everything here works on what is already on this device (docs/TRANSCRIPTS.md).
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, Copy, Download, MessageSquare, Search } from 'lucide-react';
import { findInText, paragraphsOf, pasteParts, prefsOf, searchCues, stampOf, transcriptFileName, transcriptKeyOf, transcriptMarkdown, transcriptText, transcriptTxt, type Bookmark, type Confusion, type Lecture, type Module, type Paragraph, type Range, type TranscriptCue, type TranscriptHeading } from '@core';
import { navigate, useRouteParam } from '../../router';
import { useAppState } from '../../state/store';
import { openLecture } from '../../state/workspace';
import { openAssistant } from '../../state/assistant';
import { copyTranscript, setTranscriptTimes, useTranscripts, useTranscriptsLoaded, useTranscriptTimes } from '../../state/transcripts';
import { saveBlob } from '../../state/backup';
import { toast } from '../../lib/toast';
import { EmptyState, Menu, ModuleDot } from '../../components/ui';
import { formatDate, formatMin } from '../../lib/format';
import { landmarksOf } from '@core/landmarks';
import { cleanLectureTitle } from '../backlog/present';
import Landmarks, { SHORT, type Placed } from './Landmarks';
import NoTranscript from './NoTranscript';
import SelectionBar from './SelectionBar';

export default function TranscriptView() {
  const id = useRouteParam();
  const lecture = useAppState((s) => s.lectures.find((l) => l.id === id));
  const module = useAppState((s) => s.modules.find((m) => m.id === lecture?.moduleId));
  if (!lecture || !module) {
    return (
      <Page>
        <h1 className="heading">Transcript</h1>
        <EmptyState title="This lecture is not in your list" body="Open a lecture's menu in Modules and choose View transcript." action={<button type="button" className="btn" onClick={() => navigate('backlog')}>Go to Modules</button>} />
      </Page>
    );
  }
  return <Reader key={lecture.id} lecture={lecture} module={module} />;
}

const Page = ({ children, wide }: { children: ReactNode; wide?: boolean }) => (
  <div className="w-full px-6 py-6">
    <div className={`mx-auto w-full ${wide ? 'max-w-[820px] xl:max-w-[1160px]' : 'max-w-[820px]'}`}>{children}</div>
  </div>
);

/** Back to where the reader was opened from; Backlog when the page was opened directly. */
const back = () => (history.length > 1 ? history.back() : navigate('backlog'));

const STEP = 'flex h-7 w-7 items-center justify-center rounded text-ink-2 hover:bg-raised hover:text-ink disabled:opacity-40';

interface Match {
  paragraph: number;
  /** Which match inside that paragraph; -1 = the whole paragraph (words said apart). */
  n: number;
}

/** What was typed, where it is written that way; else the places the app's search finds those words said. */
function useFind(paras: Paragraph[], cues: Parameters<typeof searchCues>[0], query: string) {
  return useMemo(() => {
    const ranges = new Map<number, Range[]>();
    const matches: Match[] = [];
    paras.forEach((p, i) => {
      const found = findInText(p.text, query);
      if (!found.length) return;
      ranges.set(i, found);
      found.forEach((_, n) => matches.push({ paragraph: i, n }));
    });
    let apart = false;
    if (!matches.length && query.trim().length > 2) {
      const seen = new Set<number>();
      for (const hit of searchCues(cues, query)) {
        let i = paras.length - 1;
        while (i > 0 && paras[i].start > hit.sec) i--;
        if (i >= 0 && !seen.has(i)) matches.push({ paragraph: i, n: -1 });
        seen.add(i);
      }
      apart = matches.length > 0;
    }
    return { ranges, matches, apart };
  }, [paras, cues, query]);
}

/**
 * What the lecturer's words point to and the student's own bookmarks and confused moments, in the order of the lecture,
 * each with the paragraph it falls in. One stray word from the lecturer is not worth a list.
 */
function placed(paras: Paragraph[], cues: TranscriptCue[], own: { bookmarks: Bookmark[]; confusions: Confusion[] }): Placed[] {
  if (!paras.length) return [];
  /** The words around a moment that was marked without writing anything. */
  const saidAt = (sec: number) => {
    let k = cues.findIndex((c) => c.start > sec);
    k = Math.max(0, (k < 0 ? cues.length : k) - 1);
    let text = '';
    for (; k < cues.length && text.length < 90; k++) text += `${text && ' '}${cues[k].text}`;
    return text;
  };
  const found = landmarksOf(cues);
  const all: Omit<Placed, 'paragraph'>[] = [
    ...(found.length < 2 ? [] : found),
    ...own.bookmarks.map((b) => ({ kind: 'bookmark' as const, sec: b.sec, text: b.label?.trim() || saidAt(b.sec) })),
    ...own.confusions.flatMap((c) => (c.target.kind === 'lecture' && c.target.sec !== undefined && !c.resolved ? [{ kind: 'confusing' as const, sec: c.target.sec, text: c.text.trim() || saidAt(c.target.sec) }] : [])),
  ];
  let i = 0;
  return all
    .sort((a, b) => a.sec - b.sec)
    .map((m) => {
      while (i < paras.length - 1 && paras[i + 1].start <= m.sec) i++;
      return { ...m, paragraph: i };
    });
}

function Reader({ lecture: l, module: m }: { lecture: Lecture; module: Module }) {
  const key = transcriptKeyOf(l);
  const record = useTranscripts().get(key ?? '');
  const loaded = useTranscriptsLoaded();
  const saved = record?.status === 'ok' && record.cues.length > 0 ? record : undefined;
  const paras = useMemo(() => (saved ? paragraphsOf(saved.cues) : []), [saved?.fetchedAt, saved?.cues.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = cleanLectureTitle(l, m);
  const text = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const found = useFind(paras, saved?.cues ?? [], query);
  const finding = query.trim().length > 0;
  const bookmarks = useAppState((s) => s.bookmarks);
  const confusions = useAppState((s) => s.confusions);
  const marks = useMemo(
    () => placed(paras, saved?.cues ?? [], { bookmarks: (bookmarks ?? []).filter((b) => b.lectureId === l.id), confusions: (confusions ?? []).filter((c) => c.target.kind === 'lecture' && c.target.id === l.id) }),
    [paras, bookmarks, confusions, l.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Jumped to from the list. A new object each time, so pressing the same one twice scrolls there twice.
  const [jump, setJump] = useState<Match>();
  const current = finding ? found.matches[Math.min(at, found.matches.length - 1)] : jump;
  const step = (d: number) => found.matches.length && setAt((i) => (Math.min(i, found.matches.length - 1) + d + found.matches.length) % found.matches.length);
  useEffect(() => {
    setAt(0);
    setJump(undefined);
  }, [query]);
  useEffect(() => {
    if (current) text.current?.querySelector(`[data-p="${current.paragraph}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [current]);

  const tutor = useAppState((s) => prefsOf({ prefs: s.prefs }).tutor.enabled);
  const times = useTranscriptTimes();
  // Only fills the panel: nothing is copied or sent until the student presses there.
  const ask = !tutor
    ? undefined
    : (lines: { start: number; text: string }[], label = 'Selected passage') => {
        const heading = { title, module: m.name };
        openAssistant({ passage: { lectureId: l.id, label, parts: pasteParts(lines, times), file: { name: transcriptFileName(title, 'txt'), text: transcriptTxt(heading, paras, times) } } });
      };

  const meta = [l.recordedAt ? formatDate(l.recordedAt, 'short') : '', formatMin(l.durationMin)].filter(Boolean).join(' · ');

  const play = l.url ? (sec: number) => openLecture(l.id, sec) : undefined;

  return (
    <Page wide={marks.length > 0}>
      <button type="button" className="btn-ghost -ml-2.5" onClick={back}>
        <ArrowLeft size={16} strokeWidth={1.75} /> Back
      </button>
      <h1 className="heading mt-2">{title}</h1>
      <p className="num mt-1 flex items-center gap-2 text-sm text-ink-3">
        <ModuleDot color={m.color} />
        <span className="truncate">
          {m.name}
          {meta && ` · ${meta}`}
        </span>
      </p>

      {!saved ? (
        loaded && <NoTranscript lecture={l} none={record?.status === 'none' ? record.fetchedAt : undefined} />
      ) : (
        <>
          <Bar>
            <div className="relative min-w-[240px] flex-1">
              <Search size={14} strokeWidth={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
              <input
                type="search"
                aria-label="Find in this transcript"
                className={`input w-full pl-9 [&::-webkit-search-cancel-button]:hidden ${finding ? 'pr-36' : ''}`}
                placeholder="Find in this transcript"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') step(e.shiftKey ? -1 : 1);
                  if (e.key === 'Escape') setQuery('');
                }}
              />
              <div className="absolute inset-y-0 right-1 flex items-center">
                <span className="num px-1.5 text-xs text-ink-3" role="status">
                  {!finding ? '' : found.matches.length ? `${Math.min(at, found.matches.length - 1) + 1} of ${found.matches.length}${found.apart ? ' places' : ''}` : 'Not found'}
                </span>
                {finding && (
                  <>
                    <button type="button" className={STEP} aria-label="Previous match" disabled={!found.matches.length} onClick={() => step(-1)}>
                      <ChevronUp size={16} />
                    </button>
                    <button type="button" className={STEP} aria-label="Next match" disabled={!found.matches.length} onClick={() => step(1)}>
                      <ChevronDown size={16} />
                    </button>
                  </>
                )}
              </div>
            </div>
            <Actions paras={paras} heading={{ title, module: m.name }} onAsk={ask && (() => ask(paras, 'Whole transcript'))} />
          </Bar>
          <div className={marks.length ? 'grid items-start gap-x-8 xl:grid-cols-[minmax(0,1fr)_300px]' : undefined}>
            <Text paras={paras} marks={marks} ranges={found.ranges} current={current} innerRef={text} onTime={play} />
            {marks.length > 0 && (
              <Landmarks
                marks={marks}
                onGo={(m) => {
                  setQuery('');
                  setJump({ paragraph: m.paragraph, n: -1 });
                }}
                onPlay={play}
              />
            )}
          </div>
          <SelectionBar container={text} paras={paras} ask={ask && ((lines) => ask(lines))} />
        </>
      )}
    </Page>
  );
}

/** Copy and download the whole thing. "Times" applies to both, and to copying a selection. */
function Actions({ paras, heading, onAsk }: { paras: Paragraph[]; heading: TranscriptHeading; onAsk?: () => void }) {
  const times = useTranscriptTimes();
  const download = (ext: 'txt' | 'md') => {
    const file = transcriptFileName(heading.title, ext);
    saveBlob(file, ext === 'md' ? transcriptMarkdown(heading, paras, times) : transcriptTxt(heading, paras, times), ext === 'md' ? 'text/markdown' : 'text/plain');
    toast(`Saved ${file} to your downloads`);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn" onClick={() => void copyTranscript(transcriptText(paras, times))}>
        <Copy size={16} strokeWidth={1.75} /> Copy
      </button>
      <label className="flex h-9 cursor-pointer items-center gap-2 px-2 text-sm text-ink-2" title="Keep the times in copied and downloaded text">
        <input type="checkbox" role="switch" className="h-4 w-4 accent-accent" checked={times} onChange={(e) => setTranscriptTimes(e.target.checked)} />
        Times
      </label>
      <Menu
        label="Download"
        align="left"
        trigger={
          <>
            <Download size={16} strokeWidth={1.75} /> Download
          </>
        }
        items={[
          { label: 'Text file (.txt)', onSelect: () => download('txt') },
          { label: 'Markdown (.md)', onSelect: () => download('md') },
        ]}
      />
      {onAsk && (
        <button type="button" className="btn" onClick={onAsk}>
          <MessageSquare size={16} strokeWidth={1.75} /> Ask ChatGPT
        </button>
      )}
    </div>
  );
}

/** Stays in reach while the text scrolls under it. */
const Bar = ({ children }: { children: ReactNode }) => <div className="lc-bar sticky top-0 z-20 -mx-3 mt-4 flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 md:top-16">{children}</div>;

function Text({
  paras,
  marks,
  ranges,
  current,
  innerRef,
  onTime,
}: {
  paras: Paragraph[];
  marks: Placed[];
  ranges: Map<number, Range[]>;
  current: Match | undefined;
  innerRef: RefObject<HTMLDivElement>;
  onTime?: (sec: number) => void;
}) {
  const time = useRef(onTime);
  time.current = onTime;
  const kinds = useMemo(() => {
    const by = new Map<number, string>();
    for (const m of marks) by.set(m.paragraph, [...new Set([...(by.get(m.paragraph)?.split('\n') ?? []), SHORT[m.kind]])].join('\n'));
    return by;
  }, [marks]);
  return (
    <div ref={innerRef} className="card mt-3 py-2" onClick={(e) => {
      const at = (e.target as HTMLElement).closest<HTMLElement>('[data-sec]');
      if (at) time.current?.(Number(at.dataset.sec));
    }}>
      {paras.map((p, i) => (
        <Row key={i} i={i} start={p.start} text={p.text} kinds={kinds.get(i)} playable={!!onTime} ranges={ranges.get(i)} current={current?.paragraph === i ? current.n : undefined} />
      ))}
    </div>
  );
}

/** Only rows whose highlights change are drawn again, and rows off screen are not laid out. */
const Row = memo(function Row({ i, start, text, kinds, playable, ranges, current }: { i: number; start: number; text: string; kinds?: string; playable: boolean; ranges?: Range[]; current?: number }) {
  let body: ReactNode = text;
  if (ranges) {
    const parts: ReactNode[] = [];
    let end = 0;
    ranges.forEach(([a, b], n) => {
      parts.push(
        text.slice(end, a),
        <mark key={n} data-current={current === n || undefined} className={`rounded-sm ${current === n ? 'bg-accent text-accent-ink' : 'bg-accent/30 text-ink'}`}>
          {text.slice(a, b)}
        </mark>,
      );
      end = b;
    });
    parts.push(text.slice(end));
    body = parts;
  }
  return (
    <div className={`grid grid-cols-[76px_minmax(0,1fr)] gap-x-3 px-3 py-2.5 [content-visibility:auto] [contain-intrinsic-size:auto_96px] ${current === -1 ? 'bg-accent/10' : ''}`}>
      <div className="flex select-none flex-col items-end">
        <button
          type="button"
          data-sec={start}
          disabled={!playable}
          title={playable ? 'Play the lecture from here' : undefined}
          aria-label={`Play from ${stampOf(start)}`}
          className="num h-7 rounded px-1.5 text-xs text-ink-3 hover:bg-raised hover:text-accent disabled:hover:bg-transparent disabled:hover:text-ink-3"
        >
          {stampOf(start)}
        </button>
        {kinds && <span className="whitespace-pre-line px-1.5 text-right text-xs leading-5 text-ink-2">{kinds}</span>}
      </div>
      <p data-p={i} className="max-w-[68ch] text-[15px] leading-7 text-ink">
        {body}
      </p>
    </div>
  );
});
