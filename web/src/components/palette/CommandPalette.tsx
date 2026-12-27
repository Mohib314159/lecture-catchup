import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Check,
  CornerDownLeft,
  Download,
  Contrast,
  ExternalLink,
  Gauge,
  Play,
  Plus,
  RotateCcw,
  Search,
  Square,
  type LucideIcon,
} from 'lucide-react';
import { today as todayFn, type AppState, type PlanTask } from '@core';
import { actions, getState, usePlan, useAppState } from '../../state/store';
import { withBackup } from '../../state/backup';
import { timer, useTimer } from '../../state/timer';
import { fuzzy } from '../../lib/fuzzy';
import { formatClock, formatMin } from '../../lib/format';
import { nextTask } from '../../lib/progress';
import { toast } from '../../lib/toast';
import { ui, useOpenPanel } from '../../lib/ui';
import { navigate } from '../../router';
import { openLecture } from '../../state/workspace';
import { openSearchTarget, useSearch } from '../../state/search';
import { TYPE_META } from '../../views/search/SearchView';
import { Modal, ModuleDot } from '../ui';
import { PAPER_LOOKS, useLook, useShade } from '../shell/appearance';
import { chooseShade } from '../shell/LookPicker';
import { NAV } from '../shell/nav';

const RECENT_KEY = 'lc:palette-recent';
const MAX_RECENT = 4;

interface Item {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  /** Coloured dot instead of an icon. */
  dot?: string;
  keywords?: string;
  hint?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  /** Return 'stay' to keep the palette open. */
  run: () => void | 'stay';
}

type Mode = { kind: 'list' } | { kind: 'addLectures'; moduleId: string };

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function pushRecent(id: string) {
  try {
    const next = [id, ...readRecent().filter((x) => x !== id)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

function taskLabel(state: AppState, t: PlanTask): string {
  const m = state.modules.find((x) => x.id === t.moduleId);
  return m ? `${m.name} · ${t.title}` : t.title;
}

function downloadExport() {
  const blob = new Blob([actions.exportJSON()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `catch-up-${todayFn()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Mark a plan task done. Partial blocks advance the item's progress by the block's fraction. */
function completeTask(t: PlanTask) {
  const s = getState();
  if (t.kind === 'lecture') {
    const l = s.lectures.find((x) => x.id === t.refId);
    if (!l) return;
    const before = { done: l.done, manualFraction: l.manualFraction, doneAt: l.doneAt };
    const next = t.isPartial ? Math.min(1, (l.manualFraction ?? 0) + t.fraction) : 1;
    if (next >= 0.999) actions.setLectureDone(l.id, true);
    else actions.updateLecture(l.id, { manualFraction: next });
    toast(next >= 0.999 ? `${taskLabel(s, t)} marked done` : `${taskLabel(s, t)}: ${Math.round(next * 100)}% done`, {
      label: 'Undo',
      run: () => actions.updateLecture(l.id, before),
    });
  } else {
    const x = s.sheets.find((y) => y.id === t.refId);
    if (!x) return;
    const before = { done: x.done, progress: x.progress, doneAt: x.doneAt };
    const next = t.isPartial ? Math.min(1, x.progress + t.fraction) : 1;
    if (next >= 0.999) actions.setSheetDone(x.id, true);
    else actions.updateSheet(x.id, { progress: next });
    toast(next >= 0.999 ? `${taskLabel(s, t)} marked done` : `${taskLabel(s, t)}: ${Math.round(next * 100)}% done`, {
      label: 'Undo',
      run: () => actions.updateSheet(x.id, before),
    });
  }
}

export function CommandPalette() {
  const open = useOpenPanel() === 'palette';
  return (
    <Modal open={open} onClose={ui.close} width={560} top bare>
      {open && <PaletteBody />}
    </Modal>
  );
}

function PaletteBody() {
  const state = useAppState((s) => s);
  const plan = usePlan();
  const t = useTimer();
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);
  const look = useLook();
  const shade = useShade();
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [confirm, setConfirm] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const recent = useMemo(readRecent, []);
  const today = todayFn();
  const searchFilters = useMemo(() => ({ limit: 5 }), []);
  const search = useSearch(mode.kind === 'list' ? query : '', searchFilters);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const next = nextTask(state, plan, today);
    const nextLecture = nextTask(state, plan, today, 'lecture');

    // Next up
    out.push({
      id: 'open-next-lecture',
      group: 'Next up',
      title: 'Open next lecture',
      subtitle: nextLecture ? `${taskLabel(state, nextLecture)}${nextLecture.url ? '' : ' · no recording link'}` : 'Nothing left to watch',
      icon: ExternalLink,
      keywords: 'watch play echo360 recording video',
      disabled: !nextLecture?.url,
      run: () => {
        if (nextLecture?.url) openLecture(nextLecture.refId);
      },
    });
    out.push({
      id: 'mark-next-done',
      group: 'Next up',
      title: 'Mark next task done',
      subtitle: next ? `${taskLabel(state, next)}${next.isPartial ? ` · ${formatMin(next.minutes)} block` : ''}` : 'Nothing planned',
      icon: Check,
      keywords: 'complete finish tick check',
      disabled: !next,
      run: () => {
        if (next) completeTask(next);
      },
    });
    if (t.running && t.task) {
      out.push({
        id: 'stop-timer',
        group: 'Next up',
        title: 'Stop focus timer',
        subtitle: `${formatClock(t.elapsedSec)} · ${t.task.title}`,
        icon: Square,
        keywords: 'pause end log time',
        run: () => {
          const min = timer.stop();
          toast(min > 0 ? `Logged ${formatMin(min)}` : 'Timer stopped · under a minute, nothing logged');
        },
      });
    } else {
      out.push({
        id: 'start-timer',
        group: 'Next up',
        title: 'Start focus timer on next task',
        subtitle: next ? taskLabel(state, next) : 'Nothing planned',
        icon: Play,
        keywords: 'focus pomodoro track time begin',
        disabled: !next,
        run: () => {
          if (!next) return;
          timer.start({ kind: next.kind, refId: next.refId, title: next.title, moduleId: next.moduleId });
          toast(`Timer started · ${taskLabel(state, next)}`);
        },
      });
    }

    // Navigation
    for (const n of NAV) {
      out.push({
        id: `go-${n.route}`,
        group: 'Go to',
        title: `Go to ${n.label}`,
        icon: n.icon,
        keywords: n.route,
        hint: <span className="kbd">{n.key}</span>,
        run: () => navigate(n.route),
      });
    }

    out.push({
      id: 'go-damage',
      group: 'Go to',
      title: 'Damage report',
      subtitle: 'How far behind, and a picture of it',
      icon: Gauge,
      keywords: 'behind backlog left share picture card catch up',
      run: () => navigate('damage'),
    });

    // Modules
    for (const m of state.modules.filter((x) => !x.archived)) {
      out.push({
        id: `add-lectures-${m.id}`,
        group: 'Modules',
        title: `Add lectures to ${m.name}`,
        dot: m.color,
        keywords: `new lecture ${m.code ?? ''}`,
        run: () => {
          setMode({ kind: 'addLectures', moduleId: m.id });
          return 'stay';
        },
      });
    }

    // The pad and LaTeX looks are light or dark
    if (PAPER_LOOKS.includes(look)) {
      const to = shade === 'dark' ? 'light' : 'dark';
      out.push({
        id: 'shade',
        group: 'Look',
        title: `Switch to ${to}`,
        icon: Contrast,
        keywords: 'dark light mode night colours appearance theme',
        run: () => chooseShade(to),
      });
    }

    // Data
    out.push({
      id: 'export',
      group: 'Data',
      title: 'Export data',
      subtitle: 'Download a JSON backup',
      icon: Download,
      keywords: 'backup save download json',
      run: () => {
        downloadExport();
        toast('Exported a JSON backup');
      },
    });
    out.push({
      id: 'reset-sample',
      group: 'Data',
      title: confirm === 'reset-sample' ? 'Press ↵ again to replace your data' : 'Reset to sample data',
      subtitle: confirm === 'reset-sample' ? 'This overwrites everything. Export first if unsure.' : undefined,
      icon: RotateCcw,
      keywords: 'reset sample demo clear',
      danger: confirm === 'reset-sample',
      run: () => {
        if (confirm !== 'reset-sample') {
          setConfirm('reset-sample');
          return 'stay';
        }
        withBackup('before-reset', () => actions.resetToSample());
        toast('Sample data loaded');
      },
    });
    return out;
  }, [state, plan, t.running, t.task, t.elapsedSec, confirm, today, look, shade]);

  // Filter + group
  const groups = useMemo(() => {
    const q = query.trim();
    if (!q) {
      const recentItems = recent.map((id) => items.find((i) => i.id === id)).filter((i): i is Item => !!i && !i.disabled);
      const recentIds = new Set(recentItems.map((i) => i.id));
      const order = ['Recent', 'Next up', 'Go to', 'Modules', 'Look', 'Data'];
      const map = new Map<string, { item: Item; indices: number[] }[]>();
      if (recentItems.length) map.set('Recent', recentItems.map((item) => ({ item, indices: [] })));
      for (const item of items) {
        if (recentIds.has(item.id)) continue;
        if (!map.has(item.group)) map.set(item.group, []);
        map.get(item.group)!.push({ item, indices: [] });
      }
      return order.filter((g) => map.has(g)).map((g) => ({ group: g, rows: map.get(g)! }));
    }
    const scored = items
      .map((item) => {
        const a = fuzzy(q, item.title);
        const b = fuzzy(q, `${item.subtitle ?? ''} ${item.keywords ?? ''} ${item.group}`);
        const score = Math.max(a ? a.score : -Infinity, b ? b.score * 0.6 : -Infinity);
        return { item, indices: a?.indices ?? [], score: score + (item.disabled ? -50 : 0) + (recent.includes(item.id) ? 5 : 0) };
      })
      .filter((r) => r.score > -Infinity)
      .sort((x, y) => y.score - x.score);
    // Letters scattered through a command's name must not beat the lecture or note that was asked for. A command
    // is meant when every word typed starts one of its words; a module's name alone is not "add lectures to it".
    const typed = q.toLowerCase().split(/\s+/);
    const starts = (text: string, w: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((x) => x.startsWith(w));
    const asked = scored.some(
      ({ item }) =>
        !item.disabled &&
        typed.every((w) => starts(`${item.title} ${item.keywords ?? ''}`, w)) &&
        (item.group !== 'Modules' || typed.some((w) => starts('add new lectures', w))),
    );
    const out: { group: string; rows: { item: Item; indices: number[] }[] }[] = scored.length ? [{ group: 'Results', rows: scored }] : [];
    const q2 = query.trim();
    const all: { item: Item; indices: number[] }[] = [
      {
        item: {
          id: 'search-all',
          group: 'Search everything',
          title: `Search everything for “${q2}”`,
          subtitle: 'Lectures, notes, sheets and PDFs',
          icon: Search,
          run: () => navigate('search', undefined, { q: q2 }),
        },
        indices: [],
      },
    ];
    const hits = search.results.slice(0, 5).map((h) => ({
        item: {
          id: `search-hit-${h.doc.id}`,
          group: 'Search everything',
          title: h.doc.title || h.doc.label || TYPE_META[h.doc.type].label,
          subtitle: h.doc.source,
          icon: TYPE_META[h.doc.type].icon,
          run: () => openSearchTarget(h.doc.target),
        } as Item,
        indices: [],
    }));
    if (hits.length && !asked) out.unshift({ group: 'Search everything', rows: [...hits, ...all] });
    else out.push({ group: 'Search everything', rows: [...all, ...hits] });
    return out;
  }, [items, query, recent, search.results]);

  const flat = useMemo(() => groups.flatMap((g) => g.rows.map((r) => r.item)), [groups]);
  const selectable = useMemo(() => flat.map((i, idx) => (i.disabled ? -1 : idx)).filter((i) => i >= 0), [flat]);

  useEffect(() => {
    setSel(selectable[0] ?? 0);
    setConfirm(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    if (sel >= flat.length || flat[sel]?.disabled) setSel(selectable[0] ?? 0);
  }, [flat, sel, selectable]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${sel}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  useEffect(() => {
    if (mode.kind === 'list') inputRef.current?.focus();
  }, [mode]);

  function run(item: Item) {
    if (item.disabled) return;
    const res = item.run();
    if (res === 'stay') return;
    pushRecent(item.id);
    ui.close();
  }

  function move(delta: number) {
    if (!selectable.length) return;
    const pos = selectable.indexOf(sel);
    const nextPos = pos < 0 ? 0 : (pos + delta + selectable.length) % selectable.length;
    setSel(selectable[nextPos]);
  }

  if (mode.kind === 'addLectures') {
    const m = state.modules.find((x) => x.id === mode.moduleId);
    return (
      <AddLecturesForm
        moduleName={m?.name ?? 'module'}
        color={m?.color ?? 'rgb(var(--c-accent))'}
        existing={state.lectures.filter((l) => l.moduleId === mode.moduleId).length}
        onBack={() => setMode({ kind: 'list' })}
        onSubmit={(count, minutes) => {
          actions.addLectures(mode.moduleId, count, minutes);
          pushRecent(`add-lectures-${mode.moduleId}`);
          toast(`Added ${count} ${count === 1 ? 'lecture' : 'lectures'} to ${m?.name ?? 'module'}`);
          ui.close();
        }}
      />
    );
  }

  let idx = -1;
  return (
    <div className="flex flex-col text-sm">
      <div className="flex h-12 items-center gap-2.5 border-b border-line px-4">
        <Search size={16} strokeWidth={1.75} className="shrink-0 text-ink-3" />
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
              e.preventDefault();
              move(1);
            } else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
              e.preventDefault();
              move(-1);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const item = flat[sel];
              if (item) run(item);
            } else if (e.key === 'Backspace' && !query && confirm) {
              setConfirm(null);
            }
          }}
          placeholder="Type a command or search"
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-4 focus:outline-none"
          aria-label="Command"
          aria-controls="palette-list"
          aria-activedescendant={flat[sel] ? `pal-${flat[sel].id}` : undefined}
          spellCheck={false}
          autoComplete="off"
        />
        <span className="kbd">esc</span>
      </div>

      <div ref={listRef} id="palette-list" role="listbox" className="max-h-[min(380px,55vh)] overflow-y-auto p-1.5">
        {groups.length === 0 && (
          <div className="px-3 py-8 text-center text-sm text-ink-3">No commands match “{query}”.</div>
        )}
        {groups.map((g) => (
          <div key={g.group} className="mb-1 last:mb-0">
            {g.group !== 'Results' && <div className="label px-2.5 pb-1 pt-2">{g.group}</div>}
            {g.rows.map(({ item, indices }) => {
              idx++;
              const i = idx;
              const active = i === sel && !item.disabled;
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  id={`pal-${item.id}`}
                  data-idx={i}
                  role="option"
                  aria-selected={active}
                  aria-disabled={item.disabled || undefined}
                  onMouseMove={() => !item.disabled && sel !== i && setSel(i)}
                  onClick={() => run(item)}
                  className={`flex h-9 cursor-pointer select-none items-center gap-2.5 rounded px-2.5 ${
                    active ? 'bg-raised' : ''
                  } ${item.disabled ? 'cursor-default opacity-45' : ''}`}
                >
                  <span className="flex w-4 shrink-0 justify-center">
                    {item.dot ? (
                      <ModuleDot color={item.dot} />
                    ) : Icon ? (
                      <Icon size={15} strokeWidth={1.75} className={item.danger ? 'text-bad' : active ? 'text-ink' : 'text-ink-3'} />
                    ) : null}
                  </span>
                  <span className={`shrink-0 ${item.danger ? 'text-bad' : 'text-ink'}`}>
                    <Highlight text={item.title} indices={indices} />
                  </span>
                  {item.subtitle && <span className="min-w-0 flex-1 truncate text-ink-3">{item.subtitle}</span>}
                  {!item.subtitle && <span className="flex-1" />}
                  {active ? (
                    <CornerDownLeft size={13} strokeWidth={1.75} className="shrink-0 text-ink-3" />
                  ) : (
                    item.hint && <span className="shrink-0">{item.hint}</span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="flex h-9 items-center gap-4 border-t border-line px-4 text-2xs text-ink-3">
        <span className="flex items-center gap-1.5">
          <span className="kbd">↑</span>
          <span className="kbd">↓</span> move
        </span>
        <span className="flex items-center gap-1.5">
          <span className="kbd">↵</span> run
        </span>
        <span className="ml-auto hidden sm:inline">
          Press <span className="kbd">?</span> for all shortcuts
        </span>
      </div>
    </div>
  );
}

function Highlight({ text, indices }: { text: string; indices: number[] }) {
  if (!indices.length) return <>{text}</>;
  const set = new Set(indices);
  return (
    <>
      {Array.from(text).map((ch, i) =>
        set.has(i) ? (
          <span key={i} className="font-semibold text-ink underline decoration-accent/60 underline-offset-2">
            {ch}
          </span>
        ) : (
          <span key={i}>{ch}</span>
        ),
      )}
    </>
  );
}

function AddLecturesForm({
  moduleName,
  color,
  existing,
  onBack,
  onSubmit,
}: {
  moduleName: string;
  color: string;
  existing: number;
  onBack: () => void;
  onSubmit: (count: number, minutes: number) => void;
}) {
  const [count, setCount] = useState('10');
  const [minutes, setMinutes] = useState('50');
  const c = Math.round(Number(count));
  const mi = Math.round(Number(minutes));
  const valid = c >= 1 && c <= 200 && mi >= 1 && mi <= 600;
  const countRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    countRef.current?.focus();
    countRef.current?.select();
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      onBack();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (valid) onSubmit(c, mi);
    }
  };

  return (
    <form
      className="text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSubmit(c, mi);
      }}
      onKeyDownCapture={onKey}
    >
      <div className="flex h-12 items-center gap-2.5 border-b border-line px-3">
        <button type="button" onClick={onBack} className="btn-ghost h-7 w-7 justify-center px-0" aria-label="Back">
          <ArrowLeft size={15} strokeWidth={1.75} />
        </button>
        <ModuleDot color={color} />
        <span className="font-medium text-ink">Add lectures to {moduleName}</span>
      </div>
      <div className="grid grid-cols-2 gap-3 p-4">
        <label className="flex flex-col gap-1.5">
          <span className="label">How many</span>
          <input
            ref={countRef}
            className="input num"
            inputMode="numeric"
            value={count}
            onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, ''))}
            aria-label="Number of lectures"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="label">Minutes each (at 1x)</span>
          <input
            className="input num"
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/[^\d]/g, ''))}
            aria-label="Minutes per lecture"
          />
        </label>
        <div className="num col-span-2 text-xs text-ink-3">
          {valid
            ? `Adds Lecture ${existing + 1}${c > 1 ? `–${existing + c}` : ''} · ${formatMin(c * mi)} of recordings`
            : 'Enter 1–200 lectures of 1–600 minutes'}
        </div>
      </div>
      <div className="flex h-12 items-center justify-end gap-2 border-t border-line px-3">
        <button type="button" className="btn-ghost" onClick={onBack}>
          Back
        </button>
        <button type="submit" className="btn-primary disabled:opacity-40" disabled={!valid}>
          <Plus size={14} strokeWidth={2} />
          Add {valid ? c : ''} {c === 1 ? 'lecture' : 'lectures'}
        </button>
      </div>
    </form>
  );
}
