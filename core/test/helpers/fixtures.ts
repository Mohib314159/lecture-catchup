import type { AppState, Lecture, Module, ProblemSheet, Plan, PlanTask, WeeklyMinutes } from '../../src/types';

export const TODAY = '2026-12-18'; // Friday
export const flat = (n: number) => [n, n, n, n, n, n, n] as WeeklyMinutes;

export function mkModule(id: string, over: Partial<Module> = {}): Module {
  return { id, name: `Mod ${id}`, color: '#8B9CF7', priority: 2, playbackSpeed: 2, overhead: 0.5, ...over };
}
export function mkLecture(moduleId: string, index: number, over: Partial<Lecture> = {}): Lecture {
  return { id: `${moduleId}-l${index}`, moduleId, index, title: `L${index}`, durationMin: 60, watchedFraction: 0, done: false, source: 'manual', ...over };
}
export function mkSheet(moduleId: string, k: number, over: Partial<ProblemSheet> = {}): ProblemSheet {
  return { id: `${moduleId}-s${k}`, moduleId, title: `S${k}`, estMin: 120, progress: 0, done: false, source: 'manual', ...over };
}
export function mkState(over: Partial<AppState> = {}): AppState {
  return {
    version: 2,
    modules: [mkModule('m1')],
    lectures: [],
    sheets: [],
    availability: { weekly: flat(540), overrides: {} },
    settings: { startDate: TODAY, targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
    sessions: [],
    ...over,
  };
}
export function withLectures(n: number, over: Partial<Lecture> = {}, state: AppState = mkState()): AppState {
  return { ...state, lectures: [...state.lectures, ...Array.from({ length: n }, (_, i) => mkLecture('m1', i + 1, over))] };
}

export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
export const allTasks = (p: Plan): PlanTask[] => p.days.flatMap((d) => d.tasks);
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random but valid state. */
export function randomState(seed: number): AppState {
  const r = rng(seed);
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const nm = int(1, 4);
  const modules: Module[] = [];
  const lectures: Lecture[] = [];
  const sheets: ProblemSheet[] = [];
  for (let m = 1; m <= nm; m++) {
    const id = `m${m}`;
    modules.push(mkModule(id, { priority: int(1, 3) as 1 | 2 | 3, playbackSpeed: [1, 1.5, 2, 3, 4][int(0, 4)], overhead: [0, 0.2, 0.5][int(0, 2)] }));
    const nl = int(0, 14);
    for (let i = 1; i <= nl; i++) {
      const done = r() < 0.2;
      lectures.push(mkLecture(id, i, { durationMin: int(20, 120), done, watchedFraction: done ? 1 : r() < 0.2 ? Math.round(r() * 80) / 100 : 0 }));
    }
    const ns = int(0, 5);
    for (let k = 1; k <= ns; k++) {
      const due = r() < 0.5 ? `2026-12-${String(int(18, 31)).padStart(2, '0')}` : undefined;
      sheets.push(mkSheet(id, k, { estMin: int(30, 240), afterLecture: r() < 0.9 ? int(0, nl + 2) : undefined, dueDate: due, progress: r() < 0.2 ? 0.5 : 0, done: r() < 0.1 }));
    }
  }
  const weekly = Array.from({ length: 7 }, () => (r() < 0.2 ? 0 : int(60, 600))) as WeeklyMinutes;
  const overrides: Record<string, number> = {};
  for (let i = 0; i < int(0, 4); i++) overrides[`2026-12-${String(int(18, 31)).padStart(2, '0')}`] = int(0, 400);
  return mkState({
    modules, lectures, sheets,
    availability: { weekly, overrides },
    settings: { startDate: TODAY, targetWeeks: int(1, 8), lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: [15, 30, 45][int(0, 2)], bufferDays: int(0, 3) },
  });
}
