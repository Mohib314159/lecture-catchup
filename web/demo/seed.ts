/**
 * Puts the made-up data into this origin's storage, and only there. If the origin already holds Catch-up data
 * that the demo did not create, nothing is read further, changed or deleted.
 */
import { DEMO_ID_PREFIX, DEMO_RESOURCES, DEMO_SHEET_ID, demoState } from '../../core/src/demo';
import { today as todayISO, toISODate } from '../../core/src/dates';
import { mergeCaptures } from '../../core/src/captures';
import { prefsOf } from '../../core/src/migrate';
import { LIBRARY_DB, STORAGE_KEYS, type AppState, type EchoWatchRecord, type LibrarySnapshot } from '../../core/src/types';
import { recomputeBusy } from '../../core/src/ics';
import { idbTranscriptStore, TRANSCRIPTS_DB } from '../../core/src/transcript-store';
import { idbFileStore } from '../src/lib/idb';
import { lectureHref, lessonIdOf } from './links';
import { startExams } from './papers';
import { codeOf, recordedDates, startCalendar } from './timetable';
import { startTranscripts } from './transcripts';

export const MARK_KEY = 'lcdemo:seed';
export const RESET_KEY = 'lcdemo:reset';
/** Raise it when the start state changes, so a tab from an older demo starts again. */
export const VERSION = 3;
const DATABASES = [LIBRARY_DB.name, 'lc-assistant', TRANSCRIPTS_DB.name];
/** Everything the product and this demo write to web storage. */
const OURS = /^(lc[:-]|lcdemo:|speed_echo360$)/;

interface Mark {
  v: number;
  day: string;
  base: string;
}

function read<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

const keys = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i)!).filter((k) => OURS.test(k));

async function hasDatabase(): Promise<boolean> {
  try {
    const all = (await indexedDB.databases?.()) ?? [];
    return all.some((d) => DATABASES.includes(d.name ?? ''));
  } catch {
    return false;
  }
}

/** 'foreign' = leave this origin alone; 'seed' = write the start state; 'keep' = carry on with this visit. */
export async function inspect(base: string, day = todayISO()): Promise<'foreign' | 'seed' | 'keep'> {
  const mark = read<Mark>(MARK_KEY);
  if (!mark) return keys(localStorage).length || (await hasDatabase()) ? 'foreign' : 'seed';
  const state = read<AppState>(STORAGE_KEYS.state);
  const modules = state?.modules ?? [];
  if (modules.length && !modules.some((m) => m.id.startsWith(DEMO_ID_PREFIX))) return 'foreign';
  const reset = sessionStorage.getItem(RESET_KEY) === '1';
  return reset || !state || mark.v !== VERSION || mark.day !== day || mark.base !== base ? 'seed' : 'keep';
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = req.onerror = done;
      // Another demo tab holds it open: it closes on versionchange; do not wait for ever.
      setTimeout(done, 1500);
    } catch {
      done();
    }
  });
}

/** Nobody does the same number every day: some of what was finished moves a day either way. */
function uneven(lectures: AppState['lectures']): AppState['lectures'] {
  const MOVE: Record<number, number[]> = { 2: [-1, 1, 1], 4: [-1], 5: [1, 1] }; // by weekday: how far the first few move
  const seen = new Map<string, number>();
  return lectures.map((l) => {
    if (!l.done || !l.doneAt) return l;
    const at = new Date(l.doneAt);
    const day = toISODate(at);
    const k = seen.get(day) ?? 0;
    seen.set(day, k + 1);
    const by = MOVE[at.getDay()]?.[k];
    if (!by) return l;
    at.setDate(at.getDate() + by);
    return at.getTime() < Date.now() ? { ...l, doneAt: at.toISOString() } : l;
  });
}

export function startState(base: string, day = todayISO(), now = new Date()): AppState {
  const state = demoState(day, {
    lectureUrl: (l) => lectureHref(l.id, base),
    lessonId: (l) => lessonIdOf(l.id),
  });
  const sheet = state.sheets.find((s) => s.id === DEMO_SHEET_ID)!;
  sheet.resourceId = DEMO_RESOURCES[0].id;
  sheet.resourceLink = 'manual';

  const modules = state.modules.map((m) => ({ ...m, code: codeOf(m.id) }));
  const calendars = [startCalendar(state, day)];
  return {
    ...state,
    modules,
    lectures: recordedDates(uneven(state.lectures), now, day),
    exams: startExams(state.lectures),
    calendars,
    // Watching from the recordings, so only the seminars take study time.
    availability: { ...state.availability, busy: recomputeBusy(calendars, undefined, day, true) },
    prefs: { ...prefsOf(state), workFromHome: true, transcripts: { save: true } },
  };
}

export function startLibrary(pdfs: typeof __DEMO_PDFS__, now: string): LibrarySnapshot {
  const resources: LibrarySnapshot['resources'] = {};
  const earlier = (hours: number) => new Date(Date.parse(now) - hours * 3600_000).toISOString();
  DEMO_RESOURCES.forEach((r, i) => {
    const pdf = pdfs.find((p) => p.file === r.file)!;
    resources[r.id] = {
      id: r.id,
      courseId: 1,
      moduleId: r.moduleId,
      title: r.title,
      kind: r.kind,
      modType: 'resource',
      // "Open on Moodle" has nothing to open here: the click gets the "needs the extension" notice.
      url: 'https://moodle.warwick.ac.uk/',
      fileName: r.file,
      mimeType: 'application/pdf',
      week: r.week,
      position: i,
      // The solutions came out yesterday, so the Inbox has something new in it.
      firstSeenAt: earlier(r.kind === 'solutions' ? 20 : 200),
      lastSeenAt: now,
      cached: { hash: pdf.hash, size: pdf.size, mimeType: 'application/pdf', cachedAt: now },
    };
  });
  return { resources, syncedAt: now };
}

/** A half-watched lecture also needs the player's own record, or it would not resume where it was left. */
export function startWatch(state: AppState, base: string, now: string): Record<string, EchoWatchRecord> {
  const watch: Record<string, EchoWatchRecord> = {};
  for (const l of state.lectures) {
    if (!l.echoLessonId) continue;
    if (l.done && l.doneAt) {
      // Watched to the end at 1.5x or 2x, which is what the recap's "time saved" adds up.
      const length = l.durationMin * 60;
      const speed = l.index % 3 ? 2 : 1.5;
      watch[l.echoLessonId] = {
        lessonId: l.echoLessonId,
        url: lectureHref(l.id, base),
        durationSec: length,
        coveredSec: length,
        maxPositionSec: length,
        positionSec: length,
        intervals: [[0, length]],
        activeSec: length / speed,
        activeByDate: { [toISODate(new Date(l.doneAt))]: length / speed },
        savedByDate: { [toISODate(new Date(l.doneAt))]: length * (1 - 1 / speed) },
        lastSpeed: speed,
        completed: true,
        firstSeenAt: l.doneAt,
        updatedAt: l.doneAt,
      };
      continue;
    }
    if (l.done || !l.positionSec) continue;
    watch[l.echoLessonId] = {
      lessonId: l.echoLessonId,
      url: lectureHref(l.id, base),
      durationSec: l.durationMin * 60,
      coveredSec: l.positionSec,
      maxPositionSec: l.positionSec,
      positionSec: l.positionSec,
      intervals: [[0, l.positionSec]],
      activeSec: 0,
      activeByDate: {},
      lastSpeed: 2,
      completed: false,
      firstSeenAt: now,
      updatedAt: now,
    };
  }
  return watch;
}

export async function seed(base: string, pdfs: typeof __DEMO_PDFS__): Promise<void> {
  for (const store of [localStorage, sessionStorage]) for (const k of keys(store)) store.removeItem(k);
  await Promise.all(DATABASES.map(deleteDatabase));
  const day = todayISO();
  const now = new Date().toISOString();
  localStorage.setItem(MARK_KEY, JSON.stringify({ v: VERSION, day, base } satisfies Mark));
  const state = startState(base, day);
  localStorage.setItem(STORAGE_KEYS.state, JSON.stringify(state));
  localStorage.setItem(STORAGE_KEYS.watch, JSON.stringify(startWatch(state, base, now)));
  localStorage.setItem(STORAGE_KEYS.library, JSON.stringify(startLibrary(pdfs, now)));
  localStorage.setItem('lc:welcomeSeen', '1');
  const transcripts = idbTranscriptStore();
  await Promise.all(startTranscripts(now).map((t) => transcripts.put(t)));
}

/** The three PDFs into the library's offline store, as if they had been downloaded. */
export async function storePdfs(base: string, pdfs: typeof __DEMO_PDFS__): Promise<void> {
  const files = idbFileStore();
  await Promise.all(
    pdfs.map(async (p) => {
      if (await files.has(p.hash)) return;
      const res = await fetch(new URL(`fixtures/${p.file}`, base));
      if (!res.ok) throw new Error(`${p.file}: ${res.status}`);
      const blob = new Blob([await res.arrayBuffer()], { type: 'application/pdf' });
      await files.put({ hash: p.hash, blob, mimeType: blob.type, size: blob.size, storedAt: new Date().toISOString(), name: p.file });
    }),
  );
}

/** Bookmarks and notes taken on the demo player, folded in the way the extension's own dashboard does it. */
export function adoptCaptures(): void {
  const state = read<AppState>(STORAGE_KEYS.state);
  if (!state) return;
  const next = mergeCaptures(state, read(STORAGE_KEYS.captures));
  if (next !== state) localStorage.setItem(STORAGE_KEYS.state, JSON.stringify(next));
}
