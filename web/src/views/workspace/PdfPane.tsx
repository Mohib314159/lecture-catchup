import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { Download, ExternalLink, FileUp, Link2, Maximize2, MoreHorizontal, Search } from 'lucide-react';
import type { DetectedQuestion, LibraryResource, ProblemSheet, SheetQuestion } from '@core';
import PdfViewer, { type PdfHandle, type PdfJump } from '../../components/pdf/PdfViewer';
import { EmptyState } from '../../components/ui';
import { Menu, type MenuItem } from '../../components/ui/Menu';
import * as library from '../../state/library';
import { ensureResourceBlob, getResourceBlob, useDownloadFailure, useLibrary } from '../../state/library';
import { linkSheetResource, readSolutionQuestions, saveLastPage, solutionPage } from '../../state/questions';
import { noteSheet } from '../../state/resume';
import { openExternal } from '../../state/workspace';
import { toast } from '../../lib/toast';
import { useSheetMarks } from './hooks';

/* The library agent may add these; they are looked up at runtime so this file compiles either way. */
type SuggestFn = (sheet: ProblemSheet) => unknown;
type ImportFn = (file: File, opts?: unknown) => Promise<unknown>;
const lib = library as unknown as Record<string, unknown>;

/** Resources that plausibly are this sheet, best first. */
export function suggest(sheet: ProblemSheet, all: LibraryResource[]): LibraryResource[] {
  const fn = lib['suggestionsForSheet'] as SuggestFn | undefined;
  if (typeof fn === 'function') {
    try {
      const out = fn(sheet);
      if (Array.isArray(out) && out.length) {
        const list = out.map((x) => (x && typeof x === 'object' && 'resource' in (x as object) ? (x as { resource: LibraryResource }).resource : x)) as LibraryResource[];
        if (list.every((x) => x && typeof x.id === 'string')) return list.slice(0, 5);
      }
    } catch {
      /* fall back to the local matcher */
    }
  }
  const num = sheet.title.match(/\d+/)?.[0];
  return all
    .filter((r) => !r.removed && r.kind !== 'solutions' && /pdf/i.test(r.mimeType ?? r.fileUrl ?? r.title ?? 'pdf'))
    .map((r) => {
      let score = 0;
      if (r.moduleId === sheet.moduleId) score += 2;
      if (r.kind === 'sheet') score += 2;
      if (num && new RegExp(`(^|\\D)0*${num}(\\D|$)`).test(r.title)) score += 3;
      if (r.cached) score += 0.5;
      return { r, score };
    })
    .filter((x) => x.score >= 4)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.r);
}

type Source = { state: 'loading' } | { state: 'ready'; blob: Blob; temporary?: boolean } | { state: 'uncached' } | { state: 'none' };

interface SolutionView {
  resourceId: string;
  title: string;
  /** Question number the solutions are positioned at, and the one being worked on now. */
  at?: string;
  current?: string;
  onAt: (label: string) => void;
}

/** What the bar over the full-size sheet can ask of it. */
export interface PaneHandle {
  viewer: PdfHandle | null;
  /** Choosing another PDF, importing one, opening the original. */
  files: MenuItem[];
}

interface Props {
  sheet: ProblemSheet;
  onSelectText: (text: string) => void;
  /** The sheet alone, filling the screen: every control is in the bar above it. */
  fullscreen: boolean;
  onFullscreen: () => void;
  handle?: Ref<PaneHandle>;
  /** The question being worked on. */
  current?: SheetQuestion;
  /** Jump the sheet PDF to a page (the question being worked on). */
  goTo?: { page: number; seq: number };
  /** Revealed solutions: shown in a second view of this pane, never a new tab. */
  solution?: SolutionView;
  view?: 'sheet' | 'solutions';
  onView?: (v: 'sheet' | 'solutions') => void;
}

export function PdfPane({ sheet, onSelectText, fullscreen, onFullscreen, handle, current, goTo, solution, view = 'sheet', onView }: Props) {
  const showSolutions = !!solution && view === 'solutions';
  const resources = useLibrary();
  const resource = sheet.resourceId ? resources.find((r) => r.id === sheet.resourceId) : undefined;
  const [source, setSource] = useState<Source>(sheet.resourceId ? { state: 'loading' } : { state: 'none' });
  const [local, setLocal] = useState<Blob | null>(null);
  const [downloading, setDownloading] = useState<{ pct?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // A question jump from before this pane mounted (full screen, the PDF tab) is not repeated:
  // the PDF reopens on the page you were reading (sheet.lastPage).
  const [mountSeq] = useState(() => goTo?.seq);
  const jumpTo = goTo && goTo.seq !== mountSeq ? goTo : undefined;
  const fileRef = useRef<HTMLInputElement>(null);
  const resourceId = sheet.resourceId;

  useEffect(() => {
    let live = true;
    setError(null);
    if (local) return;
    if (!resourceId) {
      setSource({ state: 'none' });
      return;
    }
    setSource({ state: 'loading' });
    getResourceBlob(resourceId)
      .then((b) => live && setSource(b ? { state: 'ready', blob: b } : { state: 'uncached' }))
      .catch(() => live && setSource({ state: 'uncached' }));
    return () => {
      live = false;
    };
  }, [resourceId, local, resource?.cached?.hash]);

  const failure = useDownloadFailure(resourceId);
  const resourceIdRef = useRef(resourceId);
  resourceIdRef.current = resourceId;
  const download = async () => {
    if (!resourceId) return;
    const id = resourceId;
    setError(null);
    setDownloading({});
    try {
      const blob = await ensureResourceBlob(id, (p) => setDownloading({ pct: p <= 1 ? p * 100 : p }));
      if (id !== resourceIdRef.current) return;
      setLocal(null);
      setSource({ state: 'ready', blob });
    } catch (e) {
      if (id !== resourceIdRef.current) return;
      setError(e instanceof Error ? e.message : 'Download failed.');
    } finally {
      if (id === resourceIdRef.current) setDownloading(null);
    }
  };

  // Not saved yet: fetch it straight away (once per resource) instead of asking for a click.
  const autoTried = useRef<string | null>(null);
  useEffect(() => {
    if (source.state !== 'uncached' || !resourceId || local || !resource) return;
    if (autoTried.current === resourceId) return;
    autoTried.current = resourceId;
    void download();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.state, resourceId, local, resource]);

  const importFile = async (file: File) => {
    setError(null);
    const fn = lib['importLocalPdf'] as ImportFn | undefined;
    if (typeof fn === 'function') {
      try {
        const out = await fn(file, { sheetId: sheet.id });
        const id = typeof out === 'string' ? out : out && typeof out === 'object' && 'id' in out ? String((out as { id: unknown }).id) : null;
        if (id) {
          setLocal(null);
          linkSheetResource(sheet.id, id);
          return;
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not import that file.');
        return;
      }
    }
    setLocal(file);
    setSource({ state: 'ready', blob: file, temporary: true });
    toast('Opened in memory only. It will not be kept after you close this page.');
  };

  const original = sheet.url || resource?.url || resource?.fileUrl;
  const viewerKey = source.state === 'ready' ? `${resourceId ?? 'local'}:${source.blob.size}` : 'none';

  /* ---- where the questions are, and keeping the current one in view ---- */
  const { spots, marks } = useSheetMarks(source.state === 'ready' ? source.blob : undefined, sheet.questions ?? [], current?.id);
  const [follow, setFollow] = useState<PdfJump>();
  const followed = useRef<string>();
  useEffect(() => {
    const spot = current && spots.get(current.label);
    if (!spot) return;
    // On opening, the page you were reading wins: only move within it.
    const opening = followed.current === undefined;
    if (followed.current === current.id) return;
    followed.current = current.id;
    const start = spot.stem.at(-1)?.page === spot.spans[0].page ? spot.stem.at(-1)! : spot.spans[0];
    setFollow((f) => ({ page: spot.spans[0].page, span: { top: start.top, bottom: spot.spans[0].bottom }, onlyIfHere: opening, seq: (f?.seq ?? 0.5) + 1 })); // halves: never the same number as a page jump
  }, [current, spots]);
  const viewer = useRef<PdfHandle>(null);

  const files: MenuItem[] = [
    ...(original ? [{ label: 'Open the original', icon: <ExternalLink size={15} strokeWidth={1.75} />, onSelect: () => openExternal(original, 'original') }] : []),
    { label: resourceId ? 'Change PDF' : 'Link PDF', icon: <Link2 size={15} strokeWidth={1.75} />, onSelect: () => setPicking((v) => !v) },
    { label: 'Import a PDF', icon: <FileUp size={15} strokeWidth={1.75} />, onSelect: () => fileRef.current?.click() },
  ];
  const filesRef = useRef(files);
  filesRef.current = files;
  useImperativeHandle(handle, () => ({
    get viewer() {
      return viewer.current;
    },
    get files() {
      return filesRef.current;
    },
  }));

  const tabs = solution && (
    <div role="tablist" aria-label="PDF" className="mr-1 flex shrink-0 gap-0.5 rounded-md bg-raised/70 p-0.5">
      {(['sheet', 'solutions'] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          onClick={() => onView?.(v)}
          className={`h-7 rounded-sm px-2.5 text-sm font-medium transition-colors ${view === v ? 'bg-overlay text-ink' : 'text-ink-3 hover:text-ink-2'}`}
        >
          {v === 'sheet' ? 'Sheet' : 'Solutions'}
        </button>
      ))}
    </div>
  );
  const end = (
    <>
      <Menu label="PDF options" triggerClassName="btn-ghost !px-1.5" trigger={<MoreHorizontal size={16} strokeWidth={1.75} />} items={files} />
      <button type="button" className="btn-ghost shrink-0 !px-2 font-medium text-ink" onClick={onFullscreen} aria-label="Full screen PDF" title="Just the sheet, as big as it goes, with the timer on top">
        <Maximize2 size={14} strokeWidth={2} />
        <span className="hidden [@container_(min-width:660px)]:inline">Full size</span>
      </button>
    </>
  );
  const showing = !picking && source.state === 'ready';
  // One row of controls: the viewer's own, with these added. Without a PDF on screen they get a row to themselves.
  const toolbar = !fullscreen && (showSolutions || !showing) && (
    <div className="flex h-10 shrink-0 items-center gap-1 px-2 [container-type:inline-size]">
      {tabs}
      <div className="min-w-0 flex-1 truncate text-sm text-ink-2">{showSolutions ? solution!.title : (resource?.title ?? (resourceId ? 'Linked PDF' : 'No PDF linked'))}</div>
      {end}
    </div>
  );

  let body: React.ReactNode;
  if (picking) {
    body = (
      <Picker
        sheet={sheet}
        resources={resources}
        onPick={(id) => {
          setLocal(null);
          setPicking(false);
          linkSheetResource(sheet.id, id);
        }}
        onCancel={() => setPicking(false)}
        onImport={() => fileRef.current?.click()}
      />
    );
  } else if (source.state === 'ready') {
    body = (
      <PdfViewer
        key={viewerKey}
        data={source.blob}
        initialPage={sheet.lastPage}
        onPageChange={(p) => {
          saveLastPage(sheet.id, p);
          noteSheet(sheet.id, { page: p });
        }}
        onSelectText={(t) => onSelectText(t)}
        goTo={current && spots.has(current.label) ? follow : jumpTo}
        marks={marks}
        plain={fullscreen}
        handle={viewer}
        start={tabs}
        end={end}
        className="h-full w-full"
      />
    );
  } else if (source.state === 'loading') {
    body = <div className="flex h-full items-center justify-center text-sm text-ink-3">Opening PDF...</div>;
  } else if (source.state === 'uncached') {
    body = (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState
          title={resource ? resource.title : 'This PDF is not saved on this computer'}
          body={
            downloading
              ? 'Fetching it from Moodle. It opens here as soon as it arrives, and offline next time.'
              : error
                ? failure?.detail || error
                : 'Saved PDFs open instantly, even offline.'
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button type="button" className="btn-primary" onClick={download} disabled={!!downloading}>
                <Download size={14} strokeWidth={2} />
                {downloading ? (downloading.pct !== undefined ? `Downloading ${Math.round(downloading.pct)}%` : 'Downloading…') : error ? 'Try again' : 'Download & open'}
              </button>
              {original && (
                <button type="button" className="btn" onClick={() => openExternal(original, 'original')}>
                  <ExternalLink size={14} strokeWidth={1.75} />
                  Open original
                </button>
              )}
              <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                <FileUp size={14} strokeWidth={1.75} />
                Import PDF
              </button>
            </div>
          }
        />
      </div>
    );
  } else {
    const sug = suggest(sheet, resources);
    body = (
      <div className="flex h-full flex-col items-center justify-center gap-5 overflow-y-auto p-6">
        <EmptyState
          title="No PDF linked to this sheet"
          body="Pick the sheet from your library, or open a PDF from this computer. Your question tracking works without one."
        />
        {sug.length > 0 && (
          <div className="w-full max-w-md">
            <div className="label mb-2 text-center">Suggested</div>
            <ResourceList items={sug} centred onPick={(id) => linkSheetResource(sheet.id, id)} />
          </div>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn-primary h-10" onClick={() => setPicking(true)}>
            <Link2 size={14} strokeWidth={1.75} />
            Choose from library
          </button>
          <button type="button" className="btn h-10" onClick={() => fileRef.current?.click()}>
            <FileUp size={14} strokeWidth={1.75} />
            Import PDF
          </button>
          {original && (
            <button type="button" className="btn h-10" onClick={() => openExternal(original, 'original')}>
              <ExternalLink size={14} strokeWidth={1.75} />
              Open original
            </button>
          )}
        </div>
        {error && <p className="text-sm text-bad">{error}</p>}
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {toolbar}
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importFile(f);
        }}
      />
      <div className={`relative min-h-0 flex-1 overflow-hidden ${fullscreen ? 'bg-canvas' : 'rounded-md bg-canvas/40'}`}>
        {/* The sheet stays mounted under the solutions so its scroll position is kept. */}
        <div className={`absolute inset-0 ${showSolutions ? 'pointer-events-none invisible' : ''}`} aria-hidden={showSolutions || undefined}>
          {body}
        </div>
        {solution && view === 'solutions' && (
          <div className="absolute inset-0">
            <SolutionPdf key={solution.resourceId} solution={solution} questions={sheet.questions ?? []} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The solutions PDF: from the cache (downloading it first if needed), opened at the question being
 * worked on when that page is certain. Moving on to another question offers a button, never a jump.
 */
function SolutionPdf({ solution, questions }: { solution: SolutionView; questions: SheetQuestion[] }) {
  const { resourceId, current, onAt } = solution;
  const at = solution.at ?? current;
  const [blob, setBlob] = useState<Blob | null>(null);
  const [found, setFound] = useState<DetectedQuestion[] | null>(null);
  const [state, setState] = useState<{ pct?: number; error?: string } | null>(null);
  const [goTo, setGoTo] = useState<{ page: number; seq: number }>();
  useEffect(() => {
    if (!solution.at && current) onAt(current);
  }, [solution.at, current, onAt]);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        let b = await getResourceBlob(resourceId);
        if (!b) {
          if (live) setState({});
          b = await ensureResourceBlob(resourceId, (p) => live && setState({ pct: p <= 1 ? p * 100 : p }));
        }
        const read = await readSolutionQuestions(resourceId);
        if (live) {
          setFound(read);
          setBlob(b);
          setState(null);
        }
      } catch (e) {
        if (live) setState({ error: e instanceof Error ? e.message : 'Could not open the solutions.' });
      }
    })();
    return () => {
      live = false;
    };
  }, [resourceId]);

  if (!blob || !found) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-ink-3">
        {state?.error ?? (state ? `Downloading the solutions${state.pct !== undefined ? ` ${Math.round(state.pct)}%` : '…'}` : 'Opening the solutions…')}
      </div>
    );
  }

  const pageFor = (label: string | undefined) => (label ? solutionPage(found, questions, label) : undefined);
  const moved = !!current && current !== at;
  const next = moved ? pageFor(current) : undefined;
  const lost = moved ? (next ? undefined : current) : at && !pageFor(at) ? at : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {(next || lost) && (
        <div className="flex min-h-11 shrink-0 items-center gap-3 px-3 py-1 text-sm text-ink-2" role="status">
          {next ? (
            <button
              type="button"
              className="btn h-9"
              onClick={() => {
                onAt(current!);
                setGoTo((g) => ({ page: next, seq: (g?.seq ?? 0) + 1 }));
              }}
            >
              Go to Question {current}
            </button>
          ) : (
            <span>
              Couldn't find Question {lost} in the solutions{moved ? '.' : ', so this starts at page 1.'}
            </span>
          )}
        </div>
      )}
      <PdfViewer data={blob} initialPage={pageFor(at) ?? 1} goTo={goTo} className="min-h-0 w-full flex-1" />
    </div>
  );
}

function ResourceList({ items, onPick, centred }: { items: LibraryResource[]; onPick: (id: string) => void; centred?: boolean }) {
  return (
    <ul className="space-y-1">
      {items.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onPick(r.id)}
            className={`flex w-full items-center gap-3 rounded-md px-3 py-2 transition-colors hover:bg-raised ${centred ? 'text-center' : 'text-left'}`}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-ink">{r.title}</span>
              <span className="block truncate text-xs text-ink-3">
                {[r.section, r.cached ? 'saved offline' : 'not downloaded'].filter(Boolean).join(' · ')}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Picker(props: {
  sheet: ProblemSheet;
  resources: LibraryResource[];
  onPick: (id: string) => void;
  onCancel: () => void;
  onImport: () => void;
}) {
  const [q, setQ] = useState('');
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    const base = props.resources.filter((r) => !r.removed && (!s || r.title.toLowerCase().includes(s)));
    const rank = (r: LibraryResource) => (r.moduleId === props.sheet.moduleId ? 0 : 1) + (r.kind === 'sheet' ? 0 : 0.5);
    return base.sort((a, b) => rank(a) - rank(b)).slice(0, 60);
  }, [q, props.resources, props.sheet.moduleId]);
  return (
    <div className="flex h-full flex-col p-4">
      <div className="mb-3 flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <input autoFocus className="input w-full pl-8" placeholder="Search the library" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button type="button" className="btn-ghost" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {items.length ? (
          <ResourceList items={items} onPick={props.onPick} />
        ) : (
          <EmptyState
            title="Nothing in the library yet"
            body="Moodle files appear here after a sync. You can also open a PDF from this computer."
            action={
              <button type="button" className="btn" onClick={props.onImport}>
                <FileUp size={14} strokeWidth={1.75} />
                Import PDF
              </button>
            }
          />
        )}
      </div>
    </div>
  );
}
