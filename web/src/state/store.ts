/**
 * App state store. Single source of truth for the dashboard.
 *
 * - Persists to chrome.storage.local when running inside the extension (live Echo360/Moodle data),
 *   otherwise to localStorage (Render / static hosting).
 * - Views read with useAppState(selector) and change state ONLY through `actions`.
 * - The plan is derived: usePlan() works it out from state + today. The one last shown is saved (state.kept), so
 *   that a missed day moves as little of it as possible.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  buildPlan,
  dropSampleForRealData,
  emptyState,
  hasSampleEntities,
  mergeExtensionData,
  migrateState,
  recallPlan,
  rememberPlan,
  sampleStateWithHistory,
  SCHEMA_VERSION,
  showPlan,
  STORAGE_KEYS,
  withModuleRemoved,
  today as todayFn,
  withLectureCompletion,
  withSheetDone,
  type AppState,
  type ExamPrep,
  type ExtensionData,
  type Lecture,
  type Module,
  type Plan,
  type PlanOptions,
  type ProblemSheet,
  type SeenPlans,
  type StudySession,
  type TaskKind,
} from '@core';
import { mergeCaptures } from '@core/captures';
import { within } from '@core/limit';
import { made } from '../lib/moreTime';
import { isNewer, pushState, startBridge } from './bridge';
import { isSaveBlocked, openStored, setSaveBlocked, setSaveFailed } from './upgradeSafety';

const LS_KEY = STORAGE_KEYS.state;

export const isExtension: boolean =
  typeof chrome !== 'undefined' && !!chrome.storage?.local && location.protocol === 'chrome-extension:';

/** localStorage held a copy this version could open. */
let localOpened = false;
/** It was written by a newer version, so it is not damaged: leave it. */
let localNewer = false;
// A new install starts EMPTY (never the sample): modules appear by automatic discovery.
let state: AppState = loadLocal() ?? emptyState();
let extensionData: ExtensionData | null = null;
/**
 * Extension only: the copy this page opened with, until chrome.storage has been read once. Until then nothing
 * is written, as the localStorage copy can be older (it has a size limit), and edits are kept to be made again.
 */
let opening: AppState | null = isExtension ? state : null;
let early: ((s: AppState) => AppState)[] = [];
let unsaved = false;
const READ_LIMIT_MS = 5000;
const listeners = new Set<() => void>();

function loadLocal(): AppState | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    // Keeps the original aside before upgrading; blocks saving if it cannot be opened.
    const { state: s, upgraded, newer } = openStored(raw);
    localNewer = newer;
    localOpened = !!s;
    // Upgraded from an older schema (e.g. the v3 sample cleanup): keep the upgraded copy.
    if (s && upgraded) {
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(s));
      } catch {
        /* quota: migrate again next load */
      }
    }
    return s;
  } catch {
    return null;
  }
}

function persist() {
  if (opening) {
    unsaved = true;
    return;
  }
  // Never write over stored data this version could not open.
  if (isSaveBlocked()) return;
  let ok = true;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch {
    ok = false; // full, or private mode: still in memory
  }
  if (isExtension) {
    // This is the copy that counts here; localStorage only makes the page open faster.
    void (async () => chrome.storage.local.set({ [LS_KEY]: state }))().then(
      () => setSaveFailed(false),
      () => setSaveFailed(true),
    );
    return;
  }
  setSaveFailed(!ok);
  // Mirror to the extension if connected (debounced, loop-safe). Never the sample: it would replace real data there.
  if (!state.isSample) pushState(state);
}

function emit() {
  listeners.forEach((l) => l());
}

function set(next: AppState, { save = true } = {}) {
  state = next;
  if (save) persist();
  emit();
}

/**
 * Apply an updater to state. All actions go through here. Editing the sample keeps it the sample
 * while sample entities remain (it stays demo data until real data replaces it or it is cleared).
 */
function update(fn: (s: AppState) => AppState) {
  if (opening) early.push(fn);
  const next = applied(state, fn);
  if (next !== state) set(next);
}

/**
 * When a change was made, always later than the copy it was made to. If the clock was ahead and has been put right, the
 * plain time would make every new change look older than the last one, and the other window would not take it.
 */
const stampAfter = (s: AppState): string => new Date(Math.max(Date.now(), (Date.parse(s.updatedAt ?? '') || 0) + 1)).toISOString();

function applied(s: AppState, fn: (s: AppState) => AppState): AppState {
  const changed = fn(s);
  if (changed === s) return s;
  const next = recallPlan(seen, s, changed, todayFn());
  return { ...next, isSample: next.isSample === true && hasSampleEntities(next), updatedAt: stampAfter(s) };
}

/** The student chose to replace everything. Dated now, so another window cannot put its older copy back. */
function replaceAll(next: AppState) {
  setSaveBlocked(false); // may overwrite (a copy that could not be read is kept in the snapshots)
  const dated = { ...next, updatedAt: stampAfter(state) };
  localOpened = true;
  if (opening) opening = dated;
  early = [];
  set(dated);
}

/**
 * Extension data into a state: real Echo360/Moodle data first replaces the sample (if the state is
 * the sample), then discovery and the merge, then overlay captures.
 */
function withExtensionData(s: AppState, ext: ExtensionData): AppState {
  // Lectures first, so bookmarks/notes captured on an Echo360 page can find their lecture.
  return mergeCaptures(mergeExtensionData(dropSampleForRealData(s, ext), ext), ext.captures);
}

/**
 * For feature modules (web/src/state/*.ts): change state through the same path as `actions`.
 * Return the same object to make no change. Never mutate the argument.
 */
export const mutate = update;

export function getState(): AppState {
  return state;
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read a slice of state. Re-renders when the slice changes (by reference). */
export function useAppState<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

export function useExtensionData(): ExtensionData | null {
  return useSyncExternalStore(subscribe, () => extensionData, () => extensionData);
}

const dayListeners = new Set<() => void>();
let dayTimer: ReturnType<typeof setInterval> | undefined;
const tellDay = () => dayListeners.forEach((l) => l());

/**
 * Today's date, for things on screen: a page left open past midnight, or woken the next morning, moves on to the new
 * day by itself. Looking at the clock now and then also covers sleep, travel and clocks changing.
 */
export function useToday(): string {
  return useSyncExternalStore(watchDay, todayFn, todayFn);
}

function watchDay(l: () => void) {
  if (dayListeners.size === 0) {
    dayTimer = setInterval(tellDay, 20_000);
    window.addEventListener('focus', tellDay);
    document.addEventListener('visibilitychange', tellDay);
  }
  dayListeners.add(l);
  return () => {
    dayListeners.delete(l);
    if (dayListeners.size > 0) return;
    clearInterval(dayTimer);
    window.removeEventListener('focus', tellDay);
    document.removeEventListener('visibilitychange', tellDay);
  };
}

/** The live plan for today. Pass options for what-if simulations (does not touch stored state). */
export function usePlan(opts?: PlanOptions, forDay?: string): Plan {
  const now = useToday();
  const day = forDay ?? now;
  const s = useAppState((x) => x);
  const key = JSON.stringify(opts ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plan = useMemo(() => (opts ? made(buildPlan(s, day, opts), s, day, opts) : livePlan(s, day)), [s, day, key]);
  const shown = !opts && day === now;
  useEffect(() => {
    if (shown) keepShown(s, plan);
  }, [shown, s, plan]);
  return plan;
}

/** Many parts of a page ask for the same plan at once: it is worked out once. */
let live: { s: AppState; day: string; plan: Plan } | null = null;
function livePlan(s: AppState, day: string): Plan {
  if (live?.s !== s || live.day !== day) live = { s, day, plan: made(buildPlan(s, day), s, day) };
  return live.plan;
}

/** Minutes left in each module, as the plan counts them (learned pace included), so every page shows the same. */
export function useModuleLeft(): Map<string, number> {
  const plan = usePlan();
  return useMemo(() => new Map(plan.modules.map((m) => [m.moduleId, m.remainingLectureMin + m.remainingSheetMin])), [plan]);
}

const SEEN_KEY = 'lc:plans-seen';
/** The plans shown today (core/seen.ts), on this device only: un-ticking brings back the one there was. */
let seen: SeenPlans | null = loadSeen();

function loadSeen(): SeenPlans | null {
  try {
    const s = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as SeenPlans | null;
    return s && typeof s.day === 'string' && Array.isArray(s.plans) ? s : null;
  } catch {
    return null;
  }
}

function saveSeen(next: SeenPlans | null) {
  seen = next;
  try {
    if (next) localStorage.setItem(SEEN_KEY, JSON.stringify(next));
    else localStorage.removeItem(SEEN_KEY);
  } catch {
    /* full or blocked: remembered until the page closes */
  }
}

/** Remember the plan as it was shown. Not an edit: `updatedAt` stays, so it never wins over a real change elsewhere. */
function keepShown(s: AppState, plan: Plan) {
  if (s !== state) return;
  const shown = showPlan(seen, s, plan);
  if (shown.seen !== seen) saveSeen(shown.seen);
  if (shown.state !== s) set(shown.state);
}

/* ------------------------------------------------------------------ */
/* Extension bridge                                                    */
/* ------------------------------------------------------------------ */

async function readExtension() {
  if (!isExtension) return;
  let got: Record<string, any>;
  try {
    const keys = [STORAGE_KEYS.state, STORAGE_KEYS.echoSections, STORAGE_KEYS.watch, STORAGE_KEYS.moodle, STORAGE_KEYS.captures, STORAGE_KEYS.echoCourseMap];
    // After the laptop slept the browser may never answer, which is a failed read like any other.
    const answer = await within(chrome.storage.local.get(keys), READ_LIMIT_MS, null);
    if (!answer) throw new Error('The browser did not answer.');
    got = answer;
  } catch {
    // Not known what is stored, so nothing is written over it: say so and try again.
    if (opening) {
      setSaveFailed(true);
      setTimeout(() => void readExtension(), 2000);
    }
    return;
  }
  if (opening) setSaveFailed(false);
  const stored = got[STORAGE_KEYS.state];
  // The stored copy is from an older schema: write the upgraded one back (the Echo360 overlay reads it).
  const storedOld = !!stored && stored.version !== SCHEMA_VERSION;
  const mine = opening ?? state;
  // A copy with no date can't be compared: a full one is still taken over an empty one.
  const fuller = !!stored && !stored.updatedAt && !mine.modules.length && !!stored.modules?.length;
  const adopt = !!stored && (!localOpened || fuller || isNewer(stored.updatedAt, mine.updatedAt));
  if (stored && (adopt || storedOld)) {
    const opened = openStored(stored);
    await opened.saved;
    // Unreadable stored copy: keep the local one in memory; saving stays blocked so the copy survives.
    if (adopt && opened.state) {
      state = early.reduce(applied, opened.state);
      // The localStorage copy was only damaged, and this one is whole: carry on as normal.
      if (!localOpened && !localNewer) setSaveBlocked(false);
      localOpened = true;
    }
  }
  const held = unsaved;
  opening = null;
  early = [];
  unsaved = false;
  extensionData = {
    echoSections: got[STORAGE_KEYS.echoSections] ?? {},
    watch: got[STORAGE_KEYS.watch] ?? {},
    moodle: got[STORAGE_KEYS.moodle],
    captures: got[STORAGE_KEYS.captures] ?? [],
    echoCourseMap: got[STORAGE_KEYS.echoCourseMap] ?? {},
  };
  const merged = recallPlan(seen, state, withExtensionData(state, extensionData), todayFn());
  // Only write back when the merge changed something, so two open app windows do not ping-pong.
  set(merged, { save: held || merged !== state || !stored || storedOld || isNewer(state.updatedAt, stored.updatedAt) });
}

if (isExtension) {
  void readExtension();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (
      STORAGE_KEYS.echoSections in changes ||
      STORAGE_KEYS.watch in changes ||
      STORAGE_KEYS.moodle in changes ||
      STORAGE_KEYS.captures in changes ||
      STORAGE_KEYS.echoCourseMap in changes
    ) {
      void readExtension();
    }
    // Another app window/tab saved newer state: adopt it (newest wins).
    const st = changes[STORAGE_KEYS.state]?.newValue as AppState | undefined;
    if (st && isNewer(st.updatedAt, state.updatedAt)) {
      try {
        set(migrateState(st), { save: false });
        localStorage.setItem(LS_KEY, JSON.stringify(state));
      } catch {
        /* ignore unreadable */
      }
    }
  });
}

/* --- Website: another tab saved newer state: adopt it, so this tab cannot overwrite it with a stale copy. --- */
if (!isExtension && typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== LS_KEY || !e.newValue) return;
    try {
      const other = migrateState(JSON.parse(e.newValue));
      if (isNewer(other.updatedAt, state.updatedAt)) set(other, { save: false });
    } catch {
      /* ignore unreadable */
    }
  });
}

/* --- Website <-> extension bridge (only on the hosted site, never inside the extension) --- */
if (!isExtension) {
  startBridge((ext, bridgeState) => {
    extensionData = ext;
    // Newest wins: adopt the extension's copy of the state if it is newer than ours.
    if (bridgeState && (isNewer(bridgeState.updatedAt, state.updatedAt) || (state.isSample && !bridgeState.isSample))) {
      try {
        state = migrateState(bridgeState);
      } catch {
        /* ignore */
      }
    }
    set(recallPlan(seen, state, withExtensionData(state, ext), todayFn()));
  });
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

const uid = () => Math.random().toString(36).slice(2, 10);
const nowISO = () => new Date().toISOString();

export const actions = {
  /* modules */
  addModule(m: Omit<Module, 'id'>): string {
    const id = `m-${uid()}`;
    update((s) => ({ ...s, modules: [...s.modules, { ...m, id }] }));
    return id;
  },
  updateModule(id: string, patch: Partial<Module>) {
    update((s) => ({ ...s, modules: s.modules.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
  },
  /**
   * Remove a module. A module linked to Moodle or Echo360 (e.g. discovered automatically) is
   * archived and its Moodle course excluded from discovery, so it does not come back on the next
   * sync; any other module is deleted with its lectures and sheets.
   */
  removeModule(id: string) {
    update((s) => withModuleRemoved(s, id));
  },

  /* lectures */
  /** Append `count` lectures of `durationMin` to a module, numbered after the existing ones. */
  addLectures(moduleId: string, count: number, durationMin: number) {
    update((s) => {
      const existing = s.lectures.filter((l) => l.moduleId === moduleId);
      const start = existing.reduce((mx, l) => Math.max(mx, l.index), 0);
      const added: Lecture[] = Array.from({ length: count }, (_, i) => ({
        id: `${moduleId}-l-${uid()}`,
        moduleId,
        index: start + i + 1,
        title: `Lecture ${start + i + 1}`,
        durationMin,
        watchedFraction: 0,
        done: false,
        source: 'manual',
      }));
      return { ...s, lectures: [...s.lectures, ...added] };
    });
  },
  /**
   * Patch a lecture. A patch that flips `done` (e.g. an Undo restoring an old snapshot) follows the
   * completion rules: completion provenance is set or cleared and `completionChangedAt` is stamped,
   * so an older tracker event cannot reverse it.
   */
  updateLecture(id: string, patch: Partial<Lecture>) {
    update((s) => ({
      ...s,
      lectures: s.lectures.map((l) => {
        if (l.id !== id) return l;
        const flips = 'done' in patch && patch.done !== undefined && !!patch.done !== l.done && !('completionChangedAt' in patch);
        if (!flips) return { ...l, ...patch };
        const { done, doneAt, completion, ...rest } = patch;
        let next = withLectureCompletion({ ...l, ...rest }, !!done, 'app', nowISO());
        // Restoring a snapshot that was done: keep its original doneAt / provenance.
        if (done && doneAt) next = { ...next, doneAt };
        if (done && completion) next = { ...next, completion };
        return next;
      }),
    }));
  },
  removeLecture(id: string) {
    update((s) => ({ ...s, lectures: s.lectures.filter((l) => l.id !== id) }));
  },
  /** Tick or untick from the dashboard. Never changes watchedFraction (coverage); stamps completion. */
  setLectureDone(id: string, done: boolean) {
    const at = nowISO();
    update((s) => {
      const cur = s.lectures.find((l) => l.id === id);
      if (!cur || cur.done === done) return s;
      return { ...s, lectures: s.lectures.map((l) => (l.id === id ? withLectureCompletion(l, done, 'app', at) : l)) };
    });
  },
  /**
   * Quick backlog setup: the first `n` lectures of a module done (source 'bulk') and the rest not done.
   * Only completion changes; measured coverage (watchedFraction) is left alone.
   */
  setLecturesDoneUpTo(moduleId: string, n: number) {
    const at = nowISO();
    update((s) => {
      let changed = false;
      const lectures = s.lectures.map((l) => {
        if (l.moduleId !== moduleId) return l;
        const want = l.index <= n;
        if (l.done === want) return l;
        changed = true;
        return withLectureCompletion(l, want, want ? 'bulk' : 'app', at);
      });
      return changed ? { ...s, lectures } : s;
    });
  },

  /* sheets */
  addSheet(sheet: Omit<ProblemSheet, 'id' | 'progress' | 'done' | 'source'> & Partial<ProblemSheet>): string {
    const id = `sh-${uid()}`;
    update((s) => ({
      ...s,
      sheets: [...s.sheets, { progress: 0, done: false, source: 'manual', ...sheet, id }],
    }));
    return id;
  },
  updateSheet(id: string, patch: Partial<ProblemSheet>) {
    update((s) => ({ ...s, sheets: s.sheets.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  },
  removeSheet(id: string) {
    update((s) => ({ ...s, sheets: s.sheets.filter((x) => x.id !== id) }));
  },
  /** Unticking gives a part-done sheet the share it had. */
  setSheetDone(id: string, done: boolean) {
    const at = nowISO();
    update((s) => {
      const cur = s.sheets.find((x) => x.id === id);
      if (!cur || cur.done === done) return s;
      return { ...s, sheets: s.sheets.map((x) => (x === cur ? withSheetDone(x, done, at) : x)) };
    });
  },

  /* work log */
  /** Record actual minutes worked (focus timer or manual). Also adds to the item's actualMin. */
  logSession(kind: TaskKind, refId: string, minutes: number, source: StudySession['source'] = 'timer') {
    if (minutes <= 0) return;
    update((s) => {
      const item = kind === 'lecture' ? s.lectures.find((l) => l.id === refId) : s.sheets.find((x) => x.id === refId);
      if (!item) return s;
      const session: StudySession = {
        id: `ss-${uid()}`,
        date: todayFn(),
        kind,
        refId,
        moduleId: item.moduleId,
        minutes: Math.round(minutes),
        startedAt: nowISO(),
        source,
      };
      const bump = <T extends { id: string; actualMin?: number }>(arr: T[]) =>
        arr.map((x) => (x.id === refId ? { ...x, actualMin: (x.actualMin ?? 0) + minutes } : x));
      return {
        ...s,
        sessions: [...s.sessions, session],
        lectures: kind === 'lecture' ? bump(s.lectures) : s.lectures,
        sheets: kind === 'sheet' ? bump(s.sheets) : s.sheets,
      };
    });
  },

  /* plan settings */
  setSettings(patch: Partial<AppState['settings']>) {
    update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  },
  setWeekly(weekly: AppState['availability']['weekly']) {
    update((s) => ({ ...s, availability: { ...s.availability, weekly } }));
  },
  /** Drop the kept plan, or put an earlier one back (undo). Without one the planner starts from nothing. */
  setKeptPlan(kept?: AppState['kept']) {
    update((s) => {
      const { kept: _old, ...rest } = s;
      return kept ? { ...rest, kept } : rest;
    });
    saveSeen(kept ? rememberPlan(seen, state, todayFn()) : null);
  },
  setExamPrep(moduleId: string, prep: ExamPrep) {
    update((s) => ({ ...s, exams: { ...s.exams, [moduleId]: prep } }));
  },
  setOverride(date: string, minutes: number | null) {
    update((s) => {
      const overrides = { ...s.availability.overrides };
      if (minutes === null) delete overrides[date];
      else overrides[date] = minutes;
      return { ...s, availability: { ...s.availability, overrides } };
    });
  },

  /* data */
  exportJSON(): string {
    return JSON.stringify(state, null, 2);
  },
  importJSON(json: string) {
    // Throws a readable MigrationError for files that are not Catch-up backups or are from a newer version.
    const next = migrateState(JSON.parse(json));
    // Anything found on Echo360 or Moodle since then is back at once, not only after the next reload.
    replaceAll(extensionData ? withExtensionData(next, extensionData) : next);
  },
  /** Explicit "Try with sample data" only. Real extension data replaces it again (dropSampleForRealData). */
  resetToSample() {
    replaceAll(migrateState(sampleStateWithHistory()));
  },
  /** Everything removed; modules the extension has already found are discovered again straight away. */
  clearAll() {
    const empty = emptyState();
    replaceAll(extensionData ? mergeExtensionData(empty, extensionData) : empty);
  },
};
